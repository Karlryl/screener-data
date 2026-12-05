'use strict';
/**
 * Tag 294: price-history-store — single source of truth for the on-disk layout
 * of the kumulative price history ({ ticker: [{date, close}, ...] }).
 *
 * ROOT CAUSE (CI run 29141088525, 2026-07-11): since Tag 289 (resumable
 * oldest-first pull with checkpoint writes) prices/history.json is written for
 * real again and grows structurally past GitHub's 100 MB push limit
 * (Vollausbau ~17-24k Ticker × 400 Tage ≈ 200-285 MB). The merge job's `git push`
 * is rejected ("File prices/history.json is 132.74 MB") → merge red → scoring
 * skipped → boards freeze. Every subsequent run fails identically.
 *
 * FIX (Muster wie Tag-280 17-Shard-Fundamentals-Pull): partition the store into
 * SHARD_COUNT files under prices/history/. Each shard stays well under 100 MB
 * (32 shards → ~6-9 MB each at full build), so a push never exceeds the limit.
 *
 * The shard assignment (djb2 % SHARD_COUNT) is STABLE and case-sensitive on the
 * exact ticker string as it appears as a KEY in history.json — changing it would
 * re-partition the whole store, so it is frozen here as the single owner.
 *
 * Usage:
 *   const store = require('./lib/price-history-store.js'); // or '../lib/...'
 *   const history = store.loadAll(pricesDir);              // merged { ticker: [...] }
 *   store.saveDirty(pricesDir, history, dirtyTickerSet);   // checkpoint: only touched shards
 *   store.saveAll(pricesDir, history);                     // final: all 32 shards
 *   const spySeries = store.loadShard(pricesDir, store.shardOf('SPY'))['SPY'];
 */
const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('./atomic-write.js');
const { readJsonExistingOrThrow, FEHLT } = require('./read-json.js');

const SHARD_COUNT = 32;
const HISTORY_DIRNAME = 'history';
const LEGACY_FILENAME = 'history.json';
const META_FILENAME = '_meta.json';

// djb2 (Bernstein) string hash. Deterministic, cheap, well-spread for short
// ticker strings. `>>> 0` after each step keeps the accumulator an unsigned
// 32-bit int so the result is stable across platforms (a signed overflow would
// otherwise flip the sign and change `% SHARD_COUNT`). Case-sensitive by design:
// the caller hashes the exact key string used in history.json.
function _djb2(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) + h + str.charCodeAt(i)) >>> 0; // h*33 + c, unsigned 32-bit
  }
  return h >>> 0;
}

// Map a ticker string to its shard index 0..SHARD_COUNT-1.
/**
 * Choose one of the 32 stable hash buckets for a ticker.
 * @param {string} ticker - Ticker whose string representation is hashed.
 * @returns {number} Shard index in the range 0 through 31.
 */
function shardOf(ticker) {
  return _djb2(String(ticker)) % SHARD_COUNT;
}

// Two-digit zero-padded shard filename: history-00.json .. history-31.json.
/**
 * Format a shard index as its zero-padded history filename.
 * @param {number} n - Shard index.
 * @returns {string} Filename such as history-03.json.
 */
function shardFilename(n) {
  return 'history-' + String(n).padStart(2, '0') + '.json';
}

/**
 * Resolve one shard file below the history directory.
 * @param {string} dir - Price-store root directory.
 * @param {number} n - Shard index.
 * @returns {string} Full shard path.
 */
function shardPath(dir, n) {
  return path.join(dir, HISTORY_DIRNAME, shardFilename(n));
}

/**
 * Resolve the legacy monolithic price-history file.
 * @param {string} dir - Price-store root directory.
 * @returns {string} Legacy history.json path.
 */
function legacyPath(dir) {
  return path.join(dir, LEGACY_FILENAME);
}

/**
 * Resolve the metadata file beside the price-history shards.
 * @param {string} dir - Price-store root directory.
 * @returns {string} history/_meta.json path.
 */
function metaPath(dir) {
  return path.join(dir, HISTORY_DIRNAME, META_FILENAME);
}

// A7-b (2.3-Vorbedingung): every successful store write stamps _meta.json.
// The A7 failure mode was "pull step reports success but the store file is
// never written" (25-min timeout kill before the single end-of-loop write,
// masked by continue-on-error). The stamp is written ONLY by saveAll/saveDirty,
// so its age proves the store was actually persisted — the heartbeat (0.7
// channel) alarms when it goes stale.
function _stampMeta(dir, merged, shardsWritten) {
  writeJsonAtomic(metaPath(dir), {
    schema: 'price-history-store/1',
    updatedAt: new Date().toISOString(),
    tickerCount: Object.keys(merged).length,
    shardsWritten,
  }, { indent: 0 });
}

// Read the freshness stamp. FEHLEND → null (echter Bootstrap, Aufrufer entscheidet).
// F-CGPT-008 (P0-Haertung 2026-08-09): VORHANDEN-ABER-KORRUPT wurde bisher ebenfalls zu
// null — und null schaltet in loadAll() unten die Shard-Vollstaendigkeitskontrolle KOMPLETT
// ab. Eine kaputte _meta.json liess damit einen um 31 Shards kleineren Store als
// erfolgreich geladen durchgehen (Exit 0). Korrupt wirft jetzt.
// Review-Nachzug 2026-08-09: `err.shardPath` NICHT vergessen — pull-historical-prices.js
// faellt sonst auf `histPath` zurueck, sichert die falsche Datei und meldet ein Backup,
// das es nie gab.
/**
 * Read and validate existing shard metadata while distinguishing first creation.
 * @param {string} dir - Price-store root directory.
 * @returns {Object|null} Parsed metadata, or null when the metadata file is absent.
 * @throws {Error} Existing metadata is unreadable, invalid JSON, or has an invalid tickerCount.
 */
function loadMeta(dir) {
  const p = metaPath(dir);
  let meta;
  try {
    meta = readJsonExistingOrThrow(p);
  } catch (e) {
    e.metaPath = p;
    e.shardPath = p;
    throw e;
  }
  if (meta === FEHLT) return null;
  if (!Number.isSafeInteger(meta.tickerCount) || meta.tickerCount < 0) {
    const err = new Error('price-history-store: ' + p + ' has invalid tickerCount ('
      + String(meta.tickerCount) + ') - expected a non-negative safe integer, refusing to load');
    err.metaPath = p;
    err.shardPath = p;
    throw err;
  }
  return meta;
}

function _anyShardExists(dir) {
  for (let n = 0; n < SHARD_COUNT; n++) {
    if (fs.existsSync(shardPath(dir, n))) return true;
  }
  return false;
}

// JSON.parse wirft NUR bei Syntaxfehlern. 'null', '[]', '5' und '"SPY"' parsen
// sauber durch und kommen als Rueckgabewert heraus, der fuer jeden der zehn
// Aufrufer wie eine Ticker-Karte aussieht — der Fehler schlaegt erst spaeter und
// woanders zu. Belegt am 03.08.2026: ein null aus dem Legacy-Zweig liess
// scripts/heartbeat-preis-abdeckung.js mit TypeError auf Exit 1 laufen und faerbte
// einen Schritt rot, der per Vertrag nie rot werden darf. Das ist dieselbe Klasse
// wie kaputtes JSON, also derselbe laute Wurf — mit `shardPath` fuer den
// Backup-Pfad des Aufrufers.
function _alsTickerKarte(wert, p) {
  if (!wert || typeof wert !== 'object' || Array.isArray(wert)) {
    const art = wert === null ? 'null' : Array.isArray(wert) ? 'Array' : typeof wert;
    const err = new Error('price-history-store: ' + p + ' enthaelt kein Ticker-Objekt ('
      + art + ') — unbrauchbar, refusing to load');
    err.shardPath = p;
    throw err;
  }
  return wert;
}

// Load one shard as { ticker: [{date, close}, ...] }. Missing shard → {}.
// A corrupt shard throws (fail-loud) with `err.shardPath` set so the caller can
// back it up / honour RESET_HISTORY per shard — mirrors the monolith's guard.
/**
 * Load one shard without treating corrupt existing data as an empty store.
 * @param {string} dir - Price-store root directory.
 * @param {number} n - Shard index.
 * @returns {Object<string, Array<{date: string, close: number}>>} Ticker series; empty only for an absent shard.
 * @throws {Error} The existing shard cannot be read or is not a JSON object.
 */
function loadShard(dir, n) {
  const p = shardPath(dir, n);
  if (!fs.existsSync(p)) return {};
  try {
    return _alsTickerKarte(JSON.parse(fs.readFileSync(p, 'utf8')), p);
  } catch (e) {
    e.shardPath = p; // audit/fix: label which shard failed so caller backs up the right file
    throw e;
  }
}

// Merge all shards into one { ticker: [...] } object.
// Legacy-Fallback: if NO shards exist but prices/history.json does, read that
// (read-only) — the migration reads the old monolith on the first run and this
// keeps consumers working in that window. Once any shard exists the legacy file
// is ignored (frozen on its last stand).
/**
 * Load all price shards, checking placement and counts, with a legacy-file fallback.
 * @param {string} dir - Price-store root directory.
 * @param {{only?: Set<string>}} [options] - only: keep just these tickers' series; every shard is still read and checked
 *   (one shard in memory at a time), so a partial store throws exactly as without it. Ignored on the legacy fallback.
 * @returns {Object<string, Array<{date: string, close: number}>>} Merged ticker series.
 * @throws {Error} A file is corrupt, a ticker is misplaced or duplicated, or metadata contradicts the shards.
 */
function loadAll(dir, { only } = {}) {
  const anyShardExists = _anyShardExists(dir);
  const meta = loadMeta(dir);
  if (!anyShardExists && !meta) {
    const lp = legacyPath(dir);
    if (fs.existsSync(lp)) {
      try {
        return _alsTickerKarte(JSON.parse(fs.readFileSync(lp, 'utf8')), lp);
      } catch (e) {
        e.shardPath = lp; // legacy monolith is corrupt — caller backs it up
        throw e;
      }
    }
    return {};
  }
  // BH-139: once _meta.json is stamped, saveAll has run at least once and wrote
  // ALL SHARD_COUNT files (empty ones included — see saveAll comment). A shard
  // missing at that point is not "no tickers there", it's a partial checkout/sync
  // (e.g. OneDrive) — loadAll used to merge it in as {} and silently drop every
  // ticker in that shard. Fail loud instead so a truncated store never masquerades
  // as a complete one (mirrors the corrupt-shard throw right below).
  if (meta) {
    const missing = [];
    for (let n = 0; n < SHARD_COUNT; n++) {
      if (!fs.existsSync(shardPath(dir, n))) missing.push(shardFilename(n));
    }
    if (missing.length > 0) {
      const err = new Error('price-history-store: _meta.json present but ' + missing.length +
        ' shard(s) missing (' + missing.join(', ') + ') - partial store, refusing to load');
      err.missingShards = missing;
      err.metaPath = metaPath(dir);
      throw err;
    }
  }
  const merged = {};
  const sourceShard = new Map();
  for (let n = 0; n < SHARD_COUNT; n++) {
    const shard = loadShard(dir, n); // propagates corrupt-shard throw with shardPath
    for (const t of Object.keys(shard)) {
      if (sourceShard.has(t)) {
        const duplicateShards = [shardFilename(sourceShard.get(t)), shardFilename(n)];
        const err = new Error('price-history-store: ticker ' + t + ' appears in multiple shards ('
          + duplicateShards.join(', ') + ') - ambiguous store, refusing to load');
        err.duplicateTicker = t;
        err.duplicateShards = duplicateShards;
        throw err;
      }
      const expectedShardNumber = shardOf(t);
      if (expectedShardNumber !== n) {
        const err = new Error('price-history-store: ticker ' + t + ' is stored in '
          + shardFilename(n) + ' but belongs in ' + shardFilename(expectedShardNumber)
          + ' - misplaced ticker, refusing to load');
        err.misplacedTicker = t;
        err.expectedShard = shardFilename(expectedShardNumber);
        err.actualShard = shardFilename(n);
        err.shardPath = shardPath(dir, n);
        throw err;
      }
      if (!only || only.has(t)) merged[t] = shard[t];
      sourceShard.set(t, n);
    }
  }
  // Tag 1140 (Richtungskorrektur zu Tag 1127/#207): NUR Schrumpfen ist ein Defekt.
  // Tag 1127 verlangte Gleichheit (actual !== meta) und machte damit den
  // Normalbetrieb rot: der Store ist append-only und waechst taeglich, und
  // scripts/merge-price-shards.js liest ihn per loadAll (:157), BEVOR es _meta ueber
  // den Gesamtstand neu stempelt (:165). In genau diesem Fenster traegt der
  // Shard-Satz die heutigen Neuzugaenge, waehrend _meta noch den gestrigen Stand aus
  // dem Checkout nennt — die Runner-Artefakte liefern nur history-NN.json, nie
  // _meta.json (daily-pull.yml:855-871). "Mehr Ticker als gestempelt" ist also der
  // GARANTIERTE Wachstumszustand, kein Schaden; der Stempel zieht direkt danach nach.
  // Nur WENIGER Ticker als gestempelt kann Substanz verloren haben (abgeschnittener
  // oder geleerter Shard, F-CGPT-008-Klasse) und bleibt hart.
  if (meta) {
    const actualTickerCount = sourceShard.size;
    if (actualTickerCount < meta.tickerCount) {
      const p = metaPath(dir);
      const err = new Error('price-history-store: the complete shard set carries '
        + actualTickerCount + ' ticker(s), but ' + p + ' stamps ' + meta.tickerCount
        + ' - at least one shard is truncated/incomplete, refusing to load');
      err.metaPath = p;
      err.expectedTickerCount = meta.tickerCount;
      err.actualTickerCount = actualTickerCount;
      throw err;
    }
  }
  return merged;
}

// Atomic write of one shard (compact JSON — read by scripts, not humans; the
// monolith was compact too for size). assertFinite catches a NaN/Infinity close
// that JSON.stringify would silently persist as null and poison forward returns.
/**
 * Atomically persist a complete shard after creating its directory.
 * @param {string} dir - Price-store root directory.
 * @param {number} n - Shard index.
 * @param {Object<string, Array<{date: string, close: number}>>} obj - Complete contents of that shard.
 * @returns {void} Persists the shard.
 * @throws {Error} Directory creation or finite JSON serialization/writing failed.
 */
function saveShard(dir, n, obj) {
  const shardDir = path.join(dir, HISTORY_DIRNAME);
  if (!fs.existsSync(shardDir)) fs.mkdirSync(shardDir, { recursive: true });
  writeJsonAtomic(shardPath(dir, n), obj, { indent: 0, assertFinite: true });
}

// Partition a merged { ticker: [...] } into SHARD_COUNT plain objects.
function _partition(merged) {
  const shards = new Array(SHARD_COUNT);
  for (let n = 0; n < SHARD_COUNT; n++) shards[n] = {};
  for (const t of Object.keys(merged)) shards[shardOf(t)][t] = merged[t];
  return shards;
}

// Partition + write ALL 32 shards atomically (empty shards written as {} so the
// layout is complete and loadAll never falls back to legacy afterwards).
/**
 * Partition a merged price store and persist all shards and their metadata.
 * @param {string} dir - Price-store root directory.
 * @param {Object<string, Array<{date: string, close: number}>>} merged - Complete ticker-to-series store.
 * @returns {void} Writes 32 shards and metadata.
 * @throws {Error} A shard or metadata write failed.
 */
function saveAll(dir, merged) {
  const shards = _partition(merged);
  for (let n = 0; n < SHARD_COUNT; n++) saveShard(dir, n, shards[n]);
  _stampMeta(dir, merged, SHARD_COUNT); // A7-b freshness stamp
}

// Write ONLY the shards that contain a changed ticker (checkpoint path — keeps
// write-amplification down vs. rewriting all 32 every ~100 batches). Each dirty
// shard is rebuilt COMPLETELY from `merged` (all its tickers, not just the dirty
// ones) because a shard file is overwritten whole. Returns the shard indices
// written (for logging/tests).
/**
 * Rewrite only buckets touched by dirty tickers, using their complete merged contents.
 * @param {string} dir - Price-store root directory.
 * @param {Object<string, Array<{date: string, close: number}>>} merged - Complete current store, including unchanged tickers.
 * @param {Iterable<string>} dirtyTickers - Tickers whose buckets need replacement.
 * @returns {number[]} Sorted shard indices written; empty when there are no dirty tickers.
 * @throws {Error} A shard or metadata write failed.
 */
function saveDirty(dir, merged, dirtyTickers) {
  const dirtyShards = new Set();
  for (const t of dirtyTickers) dirtyShards.add(shardOf(t));
  if (dirtyShards.size === 0) return [];
  const byShard = {};
  for (const n of dirtyShards) byShard[n] = {};
  for (const t of Object.keys(merged)) {
    const n = shardOf(t);
    if (byShard[n]) byShard[n][t] = merged[t];
  }
  const written = [...dirtyShards].sort((a, b) => a - b);
  for (const n of written) saveShard(dir, n, byShard[n]);
  _stampMeta(dir, merged, written.length); // A7-b freshness stamp
  return written;
}

// Split events (04.12.2026): Yahoo's chart events.splits per ticker, in a SIDECAR file per shard
// (history/splits-NN.json, same shardOf partition) so the series shards and every reader of them stay
// exactly as they were. Entry: { from, to, splits: [{date, numerator, denominator}] } = the events Yahoo
// reported for the fetch that covered the exchange days from..to (an empty list means "fetched, none").
// A missing file or ticker means "unknown" (stores from before this change). loadAll and the
// completeness checks above ignore these files on purpose: they are optional knowledge, not substance.
/**
 * Format a shard index as its zero-padded split-events filename.
 * @param {number} n - Shard index.
 * @returns {string} Filename such as splits-03.json.
 */
function splitsFilename(n) {
  return 'splits-' + String(n).padStart(2, '0') + '.json';
}

/**
 * Resolve one split-events sidecar file below the history directory.
 * @param {string} dir - Price-store root directory.
 * @param {number} n - Shard index.
 * @returns {string} Full sidecar path.
 */
function splitsPath(dir, n) {
  return path.join(dir, HISTORY_DIRNAME, splitsFilename(n));
}

/**
 * Load one split-events sidecar; an absent file is an empty map (unknown for every ticker).
 * @param {string} dir - Price-store root directory.
 * @param {number} n - Shard index.
 * @returns {Object<string, {from: string, to: string, splits: Array<{date: string, numerator: number, denominator: number}>}>} Entries by ticker.
 * @throws {Error} The existing file cannot be read or is not a JSON object (err.shardPath set).
 */
function loadSplitsShard(dir, n) {
  const p = splitsPath(dir, n);
  if (!fs.existsSync(p)) return {};
  let raw;
  try {
    raw = _alsTickerKarte(JSON.parse(fs.readFileSync(p, 'utf8')), p);
  } catch (e) {
    e.shardPath = p;
    throw e;
  }
  // A broken entry (date "bad", numerator 0, from after to ...) makes only its ticker unknown, loudly.
  const out = {}, broken = [];
  for (const t of Object.keys(raw)) (isValidSplitEntry(raw[t]) ? (out[t] = raw[t]) : broken.push(t));
  if (broken.length) {
    console.log('::warning::price-history-store: ' + p + ': ' + broken.length + ' broken split entr'
      + (broken.length === 1 ? 'y' : 'ies') + ' treated as unknown (' + broken.slice(0, 5).join(', ') + ')');
  }
  return out;
}

/**
 * Whether a split-events entry is complete and well-formed; anything else must count as unknown, never as "no split".
 * @param {*} e - Candidate entry {from, to, splits: [{date, numerator, denominator}]}.
 * @returns {boolean} True only for an entry every part of which is valid.
 */
function isValidSplitEntry(e) {
  return !!e && typeof e === 'object' && _isDay(e.from) && _isDay(e.to) && e.from <= e.to && Array.isArray(e.splits)
    && e.splits.every((s) => s && _isDay(s.date) && Number.isFinite(s.numerator) && s.numerator > 0
      && Number.isFinite(s.denominator) && s.denominator > 0);
}
function _isDay(x) {
  return typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !isNaN(Date.parse(x + 'T00:00:00Z'))
    && new Date(x + 'T00:00:00Z').toISOString().slice(0, 10) === x;
}

/**
 * Rewrite the split-events sidecars of the shards touched by dirty tickers, each whole from `splits`.
 * @param {string} dir - Price-store root directory.
 * @param {Object<string, object>} splits - Complete current entries (every ticker of a written shard must be in it).
 * @param {Iterable<string>} dirtyTickers - Tickers whose sidecars need replacement.
 * @returns {number[]} Sorted shard indices written.
 * @throws {Error} A sidecar write failed.
 */
function saveSplitsDirty(dir, splits, dirtyTickers) {
  const byShard = new Map();
  for (const t of dirtyTickers) byShard.set(shardOf(t), {});
  for (const t of Object.keys(splits)) {
    const obj = byShard.get(shardOf(t));
    if (obj) obj[t] = splits[t];
  }
  const shardDir = path.join(dir, HISTORY_DIRNAME);
  if (byShard.size && !fs.existsSync(shardDir)) fs.mkdirSync(shardDir, { recursive: true });
  const written = [...byShard.keys()].sort((a, b) => a - b);
  for (const n of written) writeJsonAtomic(splitsPath(dir, n), byShard.get(n), { indent: 0, assertFinite: true });
  return written;
}

module.exports = {
  SHARD_COUNT,
  splitsFilename,
  splitsPath,
  loadSplitsShard,
  saveSplitsDirty,
  isValidSplitEntry,
  shardOf,
  shardFilename,
  shardPath,
  legacyPath,
  metaPath,
  loadMeta,
  loadShard,
  loadAll,
  saveShard,
  saveAll,
  saveDirty,
};

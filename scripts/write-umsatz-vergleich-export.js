#!/usr/bin/env node
'use strict';
/**
 * W7: additive S8 SORT comparison, never changes a source board, score or rank.
 * Reads the finished v1 export and its complete relevant plausibility checks.
 * Production reads the same prepared, USD-normalized snapshots as the export writer.
 * Historical replay explicitly supplies historyDir (board-history/<day>, read only),
 * using pit.revenueQ and pit.revenueQEnds, never today's snapshots as a fallback.
 * Writes only vergleich/umsatzwachstum.json, below --out=<dir> when given, else below v1/. The daily run builds and
 * checks in a folder the Pages deploy does not copy and moves the checked file into v1/ as its last action, so an
 * unchecked list can never be published, however the step ends (Codex round 5 of #205, F1).
 */
const fs = require('node:fs');
const path = require('node:path');
const { writeJsonAtomic } = require('../lib/atomic-write.js');
const { dataDay } = require('../lib/annual-pairs.js');
const { validateCohortDelivery } = require('./write-findash-export.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { quarterDurations, currenciesMatch } = require('../lib/g31-recency.js');
const { smallcapSplitOn, istSmallcap, splitKopf } = require('../lib/smallcap-split.js'); // W21, off by default
const { loadDupIssuerShadowTable, homeListingIndex, dupIssuerRankGrund } = require('../lib/dup-issuer-shadow-table.js');

const ROOT = path.resolve(__dirname, '..');
const V1_DIR = path.join(ROOT, 'outputs', 'findash-export', 'v1');
const REL_FILE = path.join('vergleich', 'umsatzwachstum.json');
const SCHEMA = 'findash-export/v1';
const KIND = 'vergleich-umsatzwachstum';
const LIST_SIZE = 20, MIN_POOL = 40, MAX_AGE_DAYS = 183, YEAR_DAYS = 365, PAIR_TOL_DAYS = 15;
const { officialOnly, fileMark } = require('../lib/official-only.js');
const FLOOR_USD = require('../configs/market-cap-floors.json').mainUsd;
const MAX_BYTES = 1_000_000;
const DAY_MS = 864e5;
const TITEL = 'Top 20 je Branche nach Umsatzwachstum des jüngsten Quartals';
const BESCHREIBUNG = 'Diese Vergleichsliste sortiert je Branche alle bewerteten Firmen ab 800 Mio. USD Börsenwert nur nach dem Umsatzwachstum ihres jüngsten gemeldeten Quartals gegenüber dem gleichen Quartal des Vorjahres; sie ist kein Score und ändert nichts an HyperGrowth.';
const HINWEISE = [
  officialOnly() ? 'Wie die rückwärts geprüfte Fassung umfasst diese Liste nur Firmen mit US-Meldeformularen 10-K/10-Q; verwendet wird der heutige Bestand.'
    : 'Die rückwärts geprüfte Fassung umfasste nur Firmen mit US-Meldeformularen 10-K/10-Q; diese Liste verwendet den heutigen weltweiten Bestand.',
  'Branchen und Zulassung stammen aus den heutigen Boards und ihren heutigen Formeln, nicht aus den historisch rekonstruierten SEC-Beständen und deren SIC-Branchen.',
  officialOnly() ? 'Die Umsätze stammen aus den heute vorliegenden Quartals- und Jahresberichten der Firmen bei der US-Börsenaufsicht SEC, umgerechnet in USD.'
    : 'Die Umsätze stammen aus den heutigen aufbereiteten Anbieter- und Börsendaten, nicht aus der historischen SEC-Datenquelle. Verwendet werden die bereits in USD umgerechneten Werte.',
  'Der damalige Informationsstand wird hier nicht rekonstruiert. Dass eine Meldung erst am Tag nach ihrer Einreichung verwendet wird (T+1), ist hier nicht zugesichert.',
  'Die Liste wird am jeweiligen Datentag erstellt, nicht nur zu den historischen Quartalsenden. Der heutige Börsenwert ersetzt die historischen Preis- und Bestandsdaten.',
  'Bei gleichem Wachstum entscheidet das Kürzel, in der geprüften Fassung die SEC-Nummer (CIK). Weitere Börsennotierungen derselben Firma zählen nicht mehrfach; die Erkennung folgt dem heutigen Board und ist keine unabhängige weltweite Firmenprüfung.',
  'Bekannte Halbjahreswerte, unpassende Perioden und bekannte Währungsmischungen werden ausgeschlossen. Nicht gespeicherte Berichtsdauern werden nicht aus Originalmeldungen nachgeprüft; Quartale nach dem Datentag werden ausgeschlossen.',
  'Das Wachstum wird gesondert aus dem jüngsten gespeicherten Quartal und seinem datumsnahen Vorjahresquartal gerechnet. Es kann von der Board-Anzeige abweichen; mitgeführte Board-Hinweise behalten ihren ursprünglichen Feld- und Periodenbezug.',
  'Eine historische Trefferquote lässt sich nicht auf diese weltweite Liste übertragen. Sehr hohes Wachstum bleibt ungekappt und wird gekennzeichnet.',
];
// Only these checks concern selected positive quarterly pairs, market cap or issuer identity.
// Its capped zero-revenue category mixes annual and quarterly revenue: missing annual revenue
// is not an input here; missing/nonpositive newest quarterly revenue fails our own pair rule,
// even when that ticker is absent from the capped case list. Truncation alone does not block.
const WATCHER_CODES = new Set(['wachstum-extrem', 'doppelte-firma', 'boersenwert-sprung', 'quartalspaar-abstand']);
const ROW_KEYS = ['platz', 'ticker', 'name', 'country', 'track', 'marketCap', 'marketCapCurrency', 'revGrowthYoYPct',
  'revGrowthPeriodEnd', 'revGrowthPriorPeriodEnd', 'zeitraum', 'hyperGrowthRang', 'hinweise'];
// W21: on a split export the reference rank is the rank on the DELIVERED main or small-cap list. The row then also
// names that list and, when there is no rank, why. Without the split neither key exists.
const SPLIT_ROW_KEYS = ROW_KEYS.flatMap(k => k === 'hyperGrowthRang' ? [k, 'hyperGrowthListe', 'hyperGrowthRangGrund'] : [k]);
const SPLIT_FIELDS = ['smallcapSplit', 'profitableSmallcap', 'unprofitableSmallcap'];
const RANG_GRUENDE = ['nicht-ausgeliefert', 'ohne-rang'];
const SPLIT_HINWEIS = 'Der HyperGrowth-Rang gilt für die daneben genannte Liste (Hauptliste oder Small Caps unter 2 Mrd. US-Dollar Börsenwert); Firmen mit und ohne Gewinn werden dort getrennt gereiht. Er bleibt leer, wenn die hier genannte Notierung auf dieser Liste nicht gezeigt wird oder keinen Rang bekommen hat.';
const EXCLUSION_KEYS = ['zweitnotierung', 'keinQuartal', 'quartalZuAlt', 'vorjahrAbstand', 'umsatzNichtPositiv', 'unterBoersenwertGrenze'];
// Named only where it occurs, so a day without such a row keeps its bytes. Rows with only a lower bound of the size (W17) come here:
// their market value is not known, which is not the same as below the floor.
const OHNE_BOERSENWERT = 'ohneBoersenwert';

const isDay = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && Number.isFinite(Date.parse(v + 'T00:00:00Z')) && new Date(Date.parse(v + 'T00:00:00Z')).toISOString().slice(0, 10) === v;
const days = (later, earlier) => Math.round((Date.parse(later + 'T00:00:00Z') - Date.parse(earlier + 'T00:00:00Z')) / DAY_MS);
const tag = d => d.split('-').reverse().join('.');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const pairOk = (end, prior) => isDay(end) && isDay(prior) && Math.abs(days(end, prior) - YEAR_DAYS) <= PAIR_TOL_DAYS;

/** Select S8's index-0 anchor and nearest date partner, never an older positive fallback.
 * @param {object} source Stored USD revenue series and optional original prepared snapshot.
 * @returns {object} Quarter values, source/display ends and duration eligibility.
 */
function newestQuarter(source = {}) {
  const values = source.revenueQ || [], ends = source.revenueQEnds || [];
  const value = v => typeof v === 'object' && v !== null ? v.value : v;
  let prior = null, deviation = Infinity;
  if (isDay(ends[0])) for (let j = 1; j < ends.length; j++) {
    if (!isDay(ends[j])) continue;
    const d = Math.abs(days(ends[0], ends[j]) - YEAR_DAYS);
    if (d < deviation) { deviation = d; prior = j; }
  }
  if (deviation > PAIR_TOL_DAYS) prior = null;
  const snapshot = source.snapshot;
  const duration = snapshot && prior !== null ? quarterDurations(snapshot, 'revenueQ', 0, prior) : {};
  const labels = source.reportedRevenueQEnds;
  const label = i => Array.isArray(labels) && labels.length === values.length && isDay(labels[i]) ? labels[i] : ends[i];
  return { current: value(values[0]), prior: prior === null ? null : value(values[prior]),
    end: label(0), priorEnd: prior === null ? null : label(prior), sourceEnd: ends[0],
    sourcePriorEnd: prior === null ? null : ends[prior],
    invalidPeriod: !!duration.reason || duration.duration === '6M'
      || (snapshot && prior !== null && !currenciesMatch(snapshot, 'timeseries', 'revenueQ', [0, prior])) };
}

/** Why a row is outside the S8 pool. Board growth is never an input.
 * @param {object} row Full board row.
 * @param {string} day Expected data day.
 * @param {object} source Stored USD quarterly series.
 * @returns {string|null} Exclusion reason or null.
 */
function exclusionOf(row, day, source) {
  if (row.rankGrund === 'dupIssuer') return 'zweitnotierung';
  const q = newestQuarter(source);
  if (row.revGrowthBasis === 'halfYear' || q.invalidPeriod || !Number.isFinite(q.current)) return 'keinQuartal';
  if (!isDay(q.sourceEnd) || !isDay(q.end) || [q.sourceEnd, q.end].some(e => days(day, e) > MAX_AGE_DAYS || days(day, e) < 0)) return 'quartalZuAlt';
  if (!pairOk(q.end, q.priorEnd) || !pairOk(q.sourceEnd, q.sourcePriorEnd)) return 'vorjahrAbstand';
  if (!(q.current > 0 && Number.isFinite(q.prior) && q.prior > 0)) return 'umsatzNichtPositiv';
  if (!Number.isFinite(row.marketCap)) return OHNE_BOERSENWERT;
  if (!(row.marketCap >= FLOOR_USD)) return 'unterBoersenwertGrenze';
  return null;
}

let _homeListing = null; // a missing or malformed hand table throws: no list rather than one with a firm twice
const homeListing = () => (_homeListing ??= homeListingIndex(loadDupIssuerShadowTable()));
const issuerOf = ticker => homeListing().get(ticker) ?? ticker;

/**
 * One listing per issuer among the rows that passed the data rules. The rank reason cannot tell: a listing with too
 * few covered axes carries that reason instead of 'dupIssuer', and a second listing that holds the rank carries none.
 * The listing with the board rank stays; without one the home listing, then the hand table's order. Issuers and order
 * are those of the board rank (lib/dup-issuer-shadow-table.js), so an issuer with an open home listing is not grouped.
 * @param {object[]} pool Admissible rows of one board, both tracks.
 * @returns {object[]} The rows that stay; every issuer of the pool keeps exactly one.
 */
function oneListingPerIssuer(pool) {
  const all = new Set(pool.map(r => r.ticker));
  const ranked = new Set(pool.filter(r => Number.isInteger(r.rank)).map(r => r.ticker));
  const issuersWithRank = new Set([...ranked].map(issuerOf));
  return pool.filter(({ ticker }) => {
    const candidates = issuersWithRank.has(issuerOf(ticker)) ? ranked : all;
    return candidates.has(ticker) && dupIssuerRankGrund(ticker, homeListing(), candidates) === null;
  });
}

const caveatKey = key => /note|hint|hinweis|reason|flag|warning|lamp|^quarterJump$/i.test(key);
const hasCaveat = value => value && typeof value === 'object' && Object.entries(value)
  .some(([key, child]) => caveatKey(key) || hasCaveat(child));

// Display titles from findash/data-layer/lamp-legend.js (19.12.2026), no cross-repo runtime import.
const LAMP_LABELS = {
  unprofit: 'Unprofitabel', burning: 'Verbrennt Bargeld (inkl. Investitionen)',
  shortRunway: 'Kurze Kassenreichweite', highDilution: 'Hohe Verwässerung',
  peakMargin: 'Marge ungewöhnlich hoch', lowRoic: 'Schwache Kapitalrendite',
  arDivergence: 'Forderungen wachsen schneller als Umsatz', crashRisk: 'Hohe Kursschwankung',
  fcfArtefact: 'Cashflow-Ausreißer', cyclePeak: 'Zyklus-Hoch',
  burnAccelerating: 'Operativer Verlust beschleunigt sich', newestQtrSuspect: 'Neuestes Quartal wirkt fehlerhaft',
  annualCurrencyLeak: 'Währungsfehler in den Jahreszahlen', inflationSuspect: 'Hohe Inflation im Heimatland',
  shareCountDilution: 'Aktienzahl wächst schnell', opIncSynthetisch: 'Betriebsergebnis zurückgerechnet',
  opIncYahooAdjusted: 'Betriebsergebnis vom Datenanbieter', einmalertrag: 'Ein Quartal trägt den halben Umsatz',
};
const UNJUDGED_LABELS = { shortRunway: 'Kasse knapp: nicht beurteilbar' }; // field lampsUnjudged, same words as the app
const REASON_TEXT = {
  fcfMarginReason: {
    stale: 'Die Marge des freien Cashflows bleibt leer, weil die Daten zu alt sind.',
    suppressed: 'Die Marge des freien Cashflows ist wegen unsicherer Daten ausgeblendet.',
    none: 'Für die Marge des freien Cashflows fehlt ein Wert.',
    untrusted: 'Die Marge des freien Cashflows passt nicht verlässlich zu den Jahresdaten.',
    implausible: 'Die Marge des freien Cashflows bleibt wegen eines unplausiblen Werts leer.',
    'no-snapshot': 'Für die Marge des freien Cashflows fehlt der Datensatz.',
    'over-revenue': 'Der freie Cashflow übersteigt den Umsatz; die Marge bleibt leer.',
    'unknown-source': 'Die Quelle der Marge des freien Cashflows ist nicht belegt.',
    'no-period': 'Für die Marge des freien Cashflows fehlt ein gültiger Zeitraum.',
  },
  athReason: {
    'not-seeded': 'Für das Allzeithoch fehlt die historische Kursreihe.',
    'reseed-needed': 'Für das Allzeithoch muss die historische Kursreihe neu aufgebaut werden.',
  },
  price12mReason: {
    'no-series': 'Für den Kursvergleich über zwölf Monate fehlt die Kursreihe.',
    'short-series': 'Für den Kursvergleich über zwölf Monate ist die Kursreihe zu kurz.',
    gap: 'Die Kursreihe für den Vergleich über zwölf Monate enthält eine Lücke.',
    jump: 'Die Kursreihe für den Vergleich über zwölf Monate enthält einen ungeklärten Sprung.',
    'stale-series': 'Die Kursreihe für den Vergleich über zwölf Monate ist veraltet.',
    'store-unreadable': 'Die Kursreihe für den Vergleich über zwölf Monate ist nicht lesbar.',
  },
};
const FIELD_LABELS = { revenueQ: 'Quartalsumsatz', grossProfitQ: 'Quartalsbruttogewinn', marketCap: 'Börsenwert' };
const detailsOnly = key => /shadow$/i.test(key) || key === 'overviewPeriod';
const jsonContainer = text => {
  try { const parsed = JSON.parse(text); return parsed !== null && typeof parsed === 'object'; }
  catch { return false; }
};
function hintTexts(key, value) {
  if (value == null || detailsOnly(key)) return [];
  if (key === 'lamps' && Array.isArray(value)) return value.map(l => Object.hasOwn(LAMP_LABELS, l) ? LAMP_LABELS[l] : 'Unbekannte Warnlampe. Daten mit Vorsicht genießen.');
  if (key === 'lampsUnjudged' && Array.isArray(value)) return value.map(l => UNJUDGED_LABELS[l] ?? 'Eine Warnlampe ist nicht beurteilbar.');
  if (key === 'valueFlags' && Array.isArray(value)) return value.map(f => {
    const field = FIELD_LABELS[f.field] || 'Kennzahl';
    const period = isDay(f.periodEnd) ? ` für den Zeitraum bis ${tag(f.periodEnd)}` : ' ohne angegebenen Zeitraum';
    return `Offene Wertprüfung beim ${field}${period}: Der Anbieterwert weicht auffällig vom zuvor akzeptierten Wert ab.`;
  });
  if (typeof value === 'string') {
    if (Object.hasOwn(REASON_TEXT, key)) {
      const [code, date] = value.split(':');
      const text = Object.hasOwn(REASON_TEXT[key], code) ? REASON_TEXT[key][code] : null;
      return text ? [text + (isDay(date) ? ` Bezugsdatum ist der ${tag(date)}.` : '')] : [];
    }
    // Machine codes and serialized payloads stay in details, never become display text.
    return /\s/.test(value) && !jsonContainer(value) ? [value] : [];
  }
  if (Array.isArray(value)) return value.flatMap(v => hintTexts(key, v));
  if (typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) =>
    (caveatKey(k) || k === 'text' || k === 'grund' || (v && typeof v === 'object')) ? hintTexts(k, v) : []);
}

/** Preserve every source caveat, including nested fields and complete flag metadata.
 * @param {object} row Original board row (not the recomputed selection row).
 * @param {object[]} watcherCases Relevant cases, including all grouped members.
 * @returns {object[]} Verbatim details and source; text only for actual readable hints.
 */
function hinweiseOf(row, watcherCases) {
  const out = [];
  for (const [key, value] of Object.entries(row)) {
    if (!(caveatKey(key) || hasCaveat(value)) || value == null || value === ''
      || (Array.isArray(value) && !value.length)) continue;
    const texts = hintTexts(key, value);
    if (texts.length) for (const text of texts) out.push({ quelle: key, text, details: value });
    else out.push({ quelle: key, details: value });
  }
  for (const c of watcherCases) out.push({ quelle: 'plausibilitaet:' + c.code, text: c.grund, details: c });
  return out;
}

function assertInputs(index, fullBoards, watcher, day) {
  if (!isDay(day)) throw new Error('[umsatz-vergleich] no valid data day (RUN_DATE_UTC); nothing is written');
  if (!index || !Array.isArray(index.branches) || !index.branches.length) throw new Error('[umsatz-vergleich] index has no branches');
  if (index.generated_at?.slice(0, 10) !== day || !Number.isFinite(Date.parse(index.generated_at))) throw new Error('[umsatz-vergleich] index data day differs from RUN_DATE_UTC');
  const keys = Object.keys(index.counts || {}).sort().join();
  if (!keys || [...index.branches].sort().join() !== keys || Object.keys(fullBoards).sort().join() !== keys
    || Object.keys(index.boardStatus || {}).sort().join() !== keys) throw new Error('[umsatz-vergleich] incomplete boards/counts');
  if (!watcher || watcher.status !== 'ok' || watcher.vollstaendig !== true || watcher.fehler
    || watcher.exportGeneratedAt !== index.generated_at || !Array.isArray(watcher.faelle)
    || !Number.isFinite(Date.parse(watcher.generatedAt)) || Date.parse(watcher.generatedAt) < Date.parse(index.generated_at)) {
    throw new Error('[umsatz-vergleich] plausibility watcher missing, failed, partial or stale; no comparison file');
  }
  const q = watcher.quellen;
  const total = Object.values(index.counts).reduce((n, c) => n + c.profitable + c.unprofitable, 0);
  if (!q || q.boardsErwartet !== index.branches.length || q.boardsGelesen !== index.branches.length
    || !Array.isArray(q.boardsAbweichend) || q.boardsAbweichend.length || q.boardZeilen !== total
    || q.snapshotsGelesen !== total || q.snapshotsFehlend !== 0) throw new Error('[umsatz-vergleich] plausibility watcher coverage incomplete');
  for (const code of WATCHER_CODES) {
    const count = watcher.zusammenfassung?.[code];
    if (code === 'boersenwert-sprung' && count === null && watcher.quellenwechsel === true) continue; // W17: the day after a change of the source has no day before
    const listed = watcher.faelle.filter(c => c.code === code);
    if (!Number.isInteger(count) || count < 0 || count !== listed.length || watcher.gekuerzt?.[code]
      || listed.some(c => !c.board || !c.ticker || typeof c.grund !== 'string' || !c.grund)) {
      throw new Error('[umsatz-vergleich] plausibility watcher incomplete category: ' + code);
    }
  }
  for (const branch of index.branches) {
    const full = fullBoards[branch];
    if (!full || full.branch !== branch || !Array.isArray(full.profitable) || !Array.isArray(full.unprofitable)) throw new Error('[umsatz-vergleich] full board missing or malformed: ' + branch);
    const stamp = Date.parse(full.generated_at);
    if (!Number.isFinite(stamp) || full.generated_at.slice(0, 10) !== day || stamp < Date.parse(index.generated_at)
      || stamp > Date.parse(watcher.generatedAt) || !index.coverage?.generated_at
      || full.coverage?.generated_at !== index.coverage.generated_at) throw new Error('[umsatz-vergleich] full board belongs to another export run: ' + branch);
    const errors = [];
    validateCohortDelivery(full, branch, errors, { mode: 'full', counts: index.counts[branch] });
    if (errors.length) throw new Error('[umsatz-vergleich] ' + errors.join('; '));
  }
}

/**
 * W21: rank of every delivered row per list, read from the split board as delivered and never recomputed. Every list
 * must be the head of its size group in full/ of this run, so an older or wrongly split board stops the comparison list.
 * @param {object} board Parsed split v1/<branch>.json.
 * @param {object} full Parsed v1/full/<branch>.json of the same export.
 * @param {string} branch Board id for messages.
 * @returns {Map<string, number|null>} Rank by track|ticker.
 */
function listRanks(board, full, branch) {
  const ranks = new Map();
  for (const track of ['profitable', 'unprofitable']) {
    for (const [field, small] of [[track, false], [track + 'Smallcap', true]]) {
      const rows = board[field], group = full[track].filter(r => istSmallcap(r.mcapKlasse) === small);
      if (!Array.isArray(rows) || (group.length && !rows.length) || rows.some((r, i) => r.ticker !== group[i]?.ticker)) throw new Error(`[umsatz-vergleich] split board ${branch}: ${field} is not the head of its size group in full/`);
      for (const row of rows) {
        if (row.rank !== null && !Number.isInteger(row.rank)) throw new Error(`[umsatz-vergleich] split board ${branch}: ${row.ticker} has no valid rank field`);
        ranks.set(track + '|' + row.ticker, row.rank);
      }
    }
  }
  return ranks;
}

/**
 * W21 reference of one selected row: list, rank on that list, reason when there is none.
 * @param {object} row Full-board row.
 * @param {Map<string, number|null>} ranks Delivered ranks of its board.
 * @returns {{hyperGrowthRang: number|null, hyperGrowthListe: string, hyperGrowthRangGrund: string|null}} Reference fields.
 */
function listReference(row, ranks) {
  const key = row.track + '|' + row.ticker, rank = ranks.get(key) ?? null;
  return { hyperGrowthRang: rank, hyperGrowthListe: istSmallcap(row.mcapKlasse) ? 'smallcap' : 'haupt',
    hyperGrowthRangGrund: !ranks.has(key) ? 'nicht-ausgeliefert' : rank === null ? 'ohne-rang' : null };
}

/**
 * Builds the comparison list from the finished v1 export. Reads nothing but its arguments and the issuer hand table.
 * @param {object} input Parsed inputs.
 * @param {object} input.index Parsed v1/index.json.
 * @param {Object<string, object>} input.fullBoards Parsed v1/full/<branch>.json by branch id.
 * @param {Object<string, object>} input.quarterBoards Stored quarter sources by board and ticker.
 * @param {object} input.watcher Complete relevant v1/waechter/plausibilitaet.json checks.
 * @param {Object<string, object>|null} [input.splitBoards] W21: parsed split v1/<branch>.json, null without the split.
 * @param {string} input.day Data day (RUN_DATE_UTC).
 * @param {string} input.generatedAt Timestamp of this build.
 * @returns {object} The feed written to v1/vergleich/umsatzwachstum.json.
 */
function buildFeed({ index, fullBoards, quarterBoards, watcher, splitBoards = null, day, generatedAt }) {
  assertInputs(index, fullBoards, watcher, day);
  const cases = new Map();
  for (const c of watcher.faelle) {
    if (!WATCHER_CODES.has(c.code)) continue;
    const members = [{ board: c.board, ticker: c.ticker }, ...(c.werte?.zeilen || [])];
    for (const key of new Set(members.map(r => r.board + '|' + r.ticker))) {
      if (!cases.has(key)) cases.set(key, []);
      cases.get(key).push(c);
    }
  }
  const boards = index.branches.map(branch => {
    const full = fullBoards[branch];
    const cohort = [...full.profitable, ...full.unprofitable];
    const ausgeschlossen = Object.fromEntries(EXCLUSION_KEYS.map(k => [k, 0]));
    const admissible = [];
    const ranks = splitBoards ? listRanks(splitBoards[branch], full, branch) : null;
    for (const row of cohort) {
      const source = quarterBoards?.[branch]?.[row.ticker];
      if (!source) throw new Error(`[umsatz-vergleich] missing quarterly source: ${branch}/${row.ticker}`);
      const why = exclusionOf(row, day, source);
      if (why) ausgeschlossen[why] = (ausgeschlossen[why] ?? 0) + 1;
      else {
        const q = newestQuarter(source);
        const growth = (q.current / q.prior - 1) * 100;
        if (!Number.isFinite(growth)) throw new Error('[umsatz-vergleich] non-finite growth: ' + row.ticker);
        admissible.push({ ...row, revGrowthYoYPct: growth, revGrowthPeriodEnd: q.end,
          revGrowthPriorPeriodEnd: q.priorEnd, sourceRow: row });
      }
    }
    const seen = new Set();
    for (const row of admissible) {
      if (seen.has(row.ticker)) throw new Error(`[umsatz-vergleich] ${branch}: ticker ${row.ticker} twice in the cohort`);
      seen.add(row.ticker);
    }
    const pool = oneListingPerIssuer(admissible);
    ausgeschlossen.zweitnotierung += admissible.length - pool.length;
    pool.sort((a, b) => b.revGrowthYoYPct - a.revGrowthYoYPct || (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0));
    const zuKlein = pool.length < MIN_POOL;
    const rows = zuKlein ? [] : pool.slice(0, LIST_SIZE).map((row, i) => ({
      platz: i + 1,
      ticker: row.ticker,
      name: row.name ?? null,
      country: row.country ?? null,
      track: row.track,
      marketCap: row.marketCap,
      marketCapCurrency: row.marketCapCurrency ?? 'USD',
      revGrowthYoYPct: row.revGrowthYoYPct,
      revGrowthPeriodEnd: row.revGrowthPeriodEnd,
      revGrowthPriorPeriodEnd: row.revGrowthPriorPeriodEnd,
      zeitraum: `Quartal bis ${tag(row.revGrowthPeriodEnd)} gegen Quartal bis ${tag(row.revGrowthPriorPeriodEnd)}`,
      ...(ranks ? listReference(row, ranks) : { hyperGrowthRang: Number.isInteger(row.rank) ? row.rank : null }),
      hinweise: hinweiseOf(row.sourceRow, cases.get(branch + '|' + row.ticker) || []).concat(
        (row.revGrowthYoYPct > 1000 || row.revGrowthYoYPct < -95) ? [{ quelle: 'vergleich:wachstum-extrem',
          text: 'Das Umsatzwachstum dieses Quartalspaars ist auffällig hoch oder niedrig; eine kleine Vorjahresbasis kann den Ausschlag geben.',
          details: { code: 'wachstum-extrem', revGrowthYoYPct: row.revGrowthYoYPct,
            periodEnd: row.revGrowthPeriodEnd, priorPeriodEnd: row.revGrowthPriorPeriodEnd } }] : []),
    }));
    return {
      branch,
      kohorteZeilen: cohort.length,
      poolZeilen: pool.length,
      ausgeschlossen,
      hinweis: zuKlein ? `Zu wenige Firmen für eine Vergleichsliste: ${pool.length} erfüllen die Regeln, nötig sind ${MIN_POOL}.` : null,
      rows,
    };
  });
  return {
    schema: SCHEMA,
    kind: KIND,
    ...fileMark(),
    generated_at: generatedAt,
    exportGeneratedAt: index.generated_at ?? null,
    datenstand: day,
    titel: TITEL,
    beschreibung: BESCHREIBUNG,
    hinweise: splitBoards ? [...HINWEISE, SPLIT_HINWEIS] : HINWEISE,
    ...(splitBoards ? { smallcapSplit: splitKopf() } : {}),
    regeln: { listenGroesse: LIST_SIZE, mindestPool: MIN_POOL, maxQuartalsAlterTage: MAX_AGE_DAYS,
      vorjahrAbstandTage: [YEAR_DAYS - PAIR_TOL_DAYS, YEAR_DAYS + PAIR_TOL_DAYS], boersenwertGrenzeUsd: FLOOR_USD,
      basis: 'quarter', gleichstand: 'ticker' },
    plausibilitaetGelesen: true,
    boards,
  };
}

/**
 * Checks a feed against its own rules: shape, quarter basis, age against the data day, year-ago distance, positive
 * revenues, floor, one listing per issuer, sort order, list size, labels, the empty-with-note case, and the byte limit.
 * @param {object} feed Parsed feed.
 * @param {number} bytes Serialized size.
 * @returns {string[]} Problems, empty when valid.
 */
function validate(feed, bytes) {
  const errs = [];
  const err = m => errs.push(m);
  if (!feed || feed.schema !== SCHEMA || feed.kind !== KIND) return ['schema/kind wrong'];
  if (bytes > MAX_BYTES) err(`file has ${bytes} bytes, limit ${MAX_BYTES}`);
  if (!isDay(feed.datenstand)) err('datenstand is not a day');
  if (feed.titel !== TITEL || feed.beschreibung !== BESCHREIBUNG) err('title or description changed');
  if (!Array.isArray(feed.boards) || !feed.boards.length) return [...errs, 'no boards'];
  const mitSplit = 'smallcapSplit' in feed, rowKeys = (mitSplit ? SPLIT_ROW_KEYS : ROW_KEYS).join();
  for (const b of feed.boards) {
    const at = 'board ' + b.branch;
    if (!Array.isArray(b.rows)) { err(at + ': rows missing'); continue; }
    if (!Number.isInteger(b.poolZeilen) || !Number.isInteger(b.kohorteZeilen) || b.poolZeilen > b.kohorteZeilen) err(at + ': pool counts wrong');
    const exclKeys = b.ausgeschlossen && OHNE_BOERSENWERT in b.ausgeschlossen ? [...EXCLUSION_KEYS, OHNE_BOERSENWERT] : EXCLUSION_KEYS;
    const excl = exclKeys.reduce((s, k) => s + (Number.isInteger(b.ausgeschlossen?.[k]) ? b.ausgeschlossen[k] : NaN), 0);
    if (excl + b.poolZeilen !== b.kohorteZeilen) err(at + ': cohort = pool + exclusions does not hold');
    if (b.poolZeilen < MIN_POOL) {
      if (b.rows.length || typeof b.hinweis !== 'string' || !b.hinweis) err(at + ': pool below minimum needs an empty list with a note');
      continue;
    }
    if (b.hinweis !== null) err(at + ': note on a full list');
    if (b.rows.length !== Math.min(LIST_SIZE, b.poolZeilen)) err(at + `: ${b.rows.length} rows, expected ${Math.min(LIST_SIZE, b.poolZeilen)}`);
    const tickers = new Set(), issuers = new Set();
    b.rows.forEach((r, i) => {
      const w = `${at} row ${i + 1} ${r?.ticker}`;
      const keys = Object.keys(r || {});
      if (keys.join() !== rowKeys) err(w + ': keys ' + keys.join());
      if (r.platz !== i + 1) err(w + ': platz');
      if (tickers.has(r.ticker)) err(w + ': duplicate ticker');
      else if (issuers.has(issuerOf(r.ticker))) err(w + ': second listing of an issuer already on the list');
      tickers.add(r.ticker);
      issuers.add(issuerOf(r.ticker));
      if (!['profitable', 'unprofitable'].includes(r.track)) err(w + ': track');
      if (!(Number.isFinite(r.revGrowthYoYPct) && r.revGrowthYoYPct > -100)) err(w + ': growth not finite or revenue not positive');
      if (!(Number.isFinite(r.marketCap) && r.marketCap >= FLOOR_USD)) err(w + ': market cap below floor');
      if (r.marketCapCurrency !== 'USD') err(w + ': market cap not in USD');
      if (!isDay(r.revGrowthPeriodEnd) || !isDay(feed.datenstand) || days(feed.datenstand, r.revGrowthPeriodEnd) > MAX_AGE_DAYS
        || days(feed.datenstand, r.revGrowthPeriodEnd) < 0) err(w + ': quarter older than ' + MAX_AGE_DAYS + ' days or undated');
      if (!pairOk(r.revGrowthPeriodEnd, r.revGrowthPriorPeriodEnd)) err(w + ': year-ago quarter not 365 +- 15 days earlier');
      if (isDay(r.revGrowthPeriodEnd) && isDay(r.revGrowthPriorPeriodEnd)
        && r.zeitraum !== `Quartal bis ${tag(r.revGrowthPeriodEnd)} gegen Quartal bis ${tag(r.revGrowthPriorPeriodEnd)}`) err(w + ': period label');
      if (r.hyperGrowthRang !== null && !Number.isInteger(r.hyperGrowthRang)) err(w + ': hyperGrowthRang');
      if (mitSplit && (!['haupt', 'smallcap'].includes(r.hyperGrowthListe)
        || (r.hyperGrowthRang === null ? !RANG_GRUENDE.includes(r.hyperGrowthRangGrund) : r.hyperGrowthRangGrund !== null))) err(w + ': hyperGrowthListe or hyperGrowthRangGrund');
      if (!Array.isArray(r.hinweise) || r.hinweise.some(h => typeof h?.quelle !== 'string'
        || !Object.hasOwn(h, 'details') || (Object.hasOwn(h, 'text')
          && (typeof h.text !== 'string' || !h.text.trim() || jsonContainer(h.text))))) err(w + ': hinweise');
      const prev = b.rows[i - 1];
      if (prev && (prev.revGrowthYoYPct < r.revGrowthYoYPct || (prev.revGrowthYoYPct === r.revGrowthYoYPct && prev.ticker > r.ticker))) err(w + ': not sorted');
    });
  }
  return errs;
}

/**
 * W21: the split boards of this export, or null when no board is split. Read from the files, not only from the
 * switch, so a step without the switch can never put undivided ranks beside split boards. A partly split export,
 * or an unsplit one with the switch on, stops the list (the workflow then removes vergleich/).
 * @param {string} v1Dir Export directory.
 * @param {object} index Parsed v1/index.json.
 * @returns {Object<string, object>|null} Split boards by branch id.
 */
function loadSplitBoards(v1Dir, index) {
  const boards = {}, split = [];
  for (const id of index.branches) {
    const file = path.join(v1Dir, id + '.json');
    try { boards[id] = readJson(file); } catch { boards[id] = null; } // without any split board the list never needed this file
    if (boards[id] && SPLIT_FIELDS.some(k => k in boards[id])) split.push(id);
  }
  if (!split.length && !smallcapSplitOn()) return null;
  for (const id of index.branches) {
    const b = boards[id];
    if (!b || SPLIT_FIELDS.some(k => !(k in b))) throw new Error(`[umsatz-vergleich] W21: export only partly split (${split.length} of ${index.branches.length} boards), ${id} is not`);
    // The writer stamps the boards BEFORE index.json (up to half a minute on real runs), so a board is never newer.
    if (b.branch !== id || !b.coverage || b.coverage.generated_at !== index.coverage.generated_at
      || typeof b.generated_at !== 'string' || !(Date.parse(b.generated_at) <= Date.parse(index.generated_at))) throw new Error('[umsatz-vergleich] split board belongs to another export run: ' + id);
  }
  return boards;
}

function loadInputs(v1Dir, day, { historyDir, snapshotsDir = process.env.FINDASH_SNAPSHOTS_DIR || path.join(ROOT, 'snapshots') } = {}) {
  const index = readJson(path.join(v1Dir, 'index.json'));
  const fullBoards = Object.fromEntries((index.branches || []).map(id => [id, readJson(path.join(v1Dir, 'full', id + '.json'))]));
  const watcher = readJson(path.join(v1Dir, 'waechter', 'plausibilitaet.json'));
  assertInputs(index, fullBoards, watcher, day);
  const quarterBoards = {};
  for (const branch of index.branches) {
    const full = fullBoards[branch];
    let history;
    if (historyDir) {
      const h = readJson(path.join(historyDir, branch + '.json'));
      if (h.date !== day || h.board !== branch) throw new Error('[umsatz-vergleich] historical source day/board mismatch');
      history = new Map();
      for (const track of ['profitable', 'unprofitable']) {
        const rows = h.cohort?.[track];
        if (!Array.isArray(rows) || rows.length !== index.counts[branch][track]
          || h.cohortCount?.[track] !== rows.length) throw new Error('[umsatz-vergleich] historical source incomplete');
        for (const r of rows) {
          if (history.has(r.ticker)) throw new Error('[umsatz-vergleich] duplicate historical source');
          history.set(r.ticker, { ...r, track });
        }
      }
    }
    quarterBoards[branch] = {};
    for (const row of [...full.profitable, ...full.unprofitable]) {
      if (history) {
        const h = history.get(row.ticker);
        if (!h || h.track !== row.track || h.pit?.marketCap !== row.marketCap) throw new Error('[umsatz-vergleich] historical source does not match export: ' + row.ticker);
        quarterBoards[branch][row.ticker] = h.pit;
      } else {
        const snapshot = prepareSnapshot(readJson(path.join(snapshotsDir, safeSnapshotFilename(row.ticker))));
        if (snapshot?.meta?.ticker !== row.ticker || snapshot.marketCap?.value !== row.marketCap) throw new Error('[umsatz-vergleich] snapshot does not match export: ' + row.ticker);
        quarterBoards[branch][row.ticker] = { ...snapshot.timeseries, snapshot };
      }
    }
  }
  return { index, fullBoards, quarterBoards, watcher, splitBoards: loadSplitBoards(v1Dir, index) };
}

/**
 * Writes v1/vergleich/umsatzwachstum.json from the finished export in v1Dir.
 * @param {object} [opts] Options.
 * @param {string} [opts.v1Dir] Export directory (default outputs/findash-export/v1).
 * @param {string} [opts.outDir] Directory the list is written below (default v1Dir).
 * @param {string|null} [opts.day] Data day (default RUN_DATE_UTC).
 * @param {string} [opts.historyDir] Explicit dated history directory for historical replay.
 * @param {string} [opts.snapshotsDir] Prepared production snapshot input directory.
 * @param {string} [opts.generatedAt] Timestamp (default now).
 * @returns {{file:string, feed:object}} Written path and feed.
 */
function build({ v1Dir = V1_DIR, outDir = v1Dir, day = dataDay(), generatedAt = new Date().toISOString(), historyDir, snapshotsDir } = {}) {
  if (!isDay(day)) throw new Error('[umsatz-vergleich] no valid data day (RUN_DATE_UTC); nothing is written');
  const feed = buildFeed({ ...loadInputs(v1Dir, day, { historyDir, snapshotsDir }), day, generatedAt });
  const problems = validate(feed, Buffer.byteLength(JSON.stringify(feed) + '\n'));
  if (problems.length) throw new Error('[umsatz-vergleich] built feed invalid: ' + problems.slice(0, 5).join('; '));
  const file = path.join(outDir, REL_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJsonAtomic(file, feed, { assertFinite: true, indent: 0 });
  return { file, feed };
}

/**
 * Validates the written file and checks that a rebuild from the same export gives the same lists.
 * @param {object} [opts] Options.
 * @param {string} [opts.v1Dir] Export directory.
 * @param {string} [opts.outDir] Directory the list lies below (default v1Dir).
 * @param {string} [opts.day] Independently expected day, default RUN_DATE_UTC.
 * @param {string} [opts.historyDir] Explicit dated history directory for replay.
 * @param {string} [opts.snapshotsDir] Production snapshot directory.
 * @returns {string[]} Problems, empty when valid.
 */
function check({ v1Dir = V1_DIR, outDir = v1Dir, day = dataDay(), historyDir, snapshotsDir } = {}) {
  const file = path.join(outDir, REL_FILE);
  if (!fs.existsSync(file)) return ['file missing: ' + REL_FILE];
  const bytes = fs.statSync(file).size;
  let feed;
  try { feed = readJson(file); } catch (e) { return ['file does not parse: ' + e.message]; }
  const errs = validate(feed, bytes);
  if (errs.length) return errs;
  if (feed.datenstand !== day) return ['datenstand differs from expected RUN_DATE_UTC'];
  let again;
  try { again = buildFeed({ ...loadInputs(v1Dir, day, { historyDir, snapshotsDir }), day, generatedAt: feed.generated_at }); }
  catch (e) { return [e.message]; }
  if (JSON.stringify(again) !== JSON.stringify(feed)) errs.push('file differs from a rebuild from the same export (stale or edited)');
  return errs;
}

/**
 * Command line: [--check] [--out=<dir>].
 * @param {string[]} argv Arguments.
 * @param {{build:Function, check:Function}} [api] The two actions; tests pass recorders.
 * @returns {number} Exit code.
 */
function main(argv, api = { build, check }) {
  const unknown = argv.find(a => a !== '--check' && !/^--out=./.test(a));
  if (unknown !== undefined) throw new Error('unknown argument ' + unknown);
  const out = argv.find(a => a.startsWith('--out='));
  const dirs = out ? { outDir: path.resolve(out.slice(6)) } : {};
  if (argv.includes('--check')) {
    const errs = api.check(dirs);
    if (errs.length) { console.error('[umsatz-vergleich] --check FAILED:\n  ' + errs.slice(0, 20).join('\n  ')); return 1; }
    console.log('[umsatz-vergleich] --check OK');
    return 0;
  }
  const { file, feed } = api.build(dirs);
  console.log(`[umsatz-vergleich] ${path.relative(ROOT, file)}: ` + feed.boards.map(b => `${b.branch} ${b.rows.length}/${b.poolZeilen}`).join(', '));
  return 0;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) { console.error('[umsatz-vergleich] no comparison file: ' + e.message); process.exitCode = 1; }
}
module.exports = { newestQuarter, buildFeed, validate, build, check, main, exclusionOf, hinweiseOf, REL_FILE, ROW_KEYS, SPLIT_ROW_KEYS, EXCLUSION_KEYS, LIST_SIZE, MIN_POOL, MAX_AGE_DAYS };

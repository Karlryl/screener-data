#!/usr/bin/env node
'use strict';
/**
 * Daily-run expectations: checks the predictions that number-changing PRs committed to
 * data-health/erwartungen.json and data-health/erwartungen/*.json against the published findash export, in seconds
 * and without helpers.
 *
 * New entries go to data-health/erwartungen/pr<NNN>.json, one file per PR (a JSON array of entries in the format below;
 * the name is free, only the .json ending counts). That ends the merge conflicts of one shared array. The old
 * data-health/erwartungen.json keeps working unchanged; its entries come first, then the directory's files in name
 * order. An id must be unique across all files (exit 2 otherwise); a file that does not parse is named in the error;
 * a missing directory is fine. The directory is the --erwartungen file's path without its .json ending.
 *
 *   node scripts/tageslauf-erwartungen.js [--export <dir | https base url>] [--erwartungen <file>]
 *                                         [--datum YYYY-MM-DD] [--out <json file>]
 *
 * Defaults: the gh-pages export v1 and the committed files. An entry is due when gueltigAb <= the export's
 * data day (Europe/Berlin date of index.json generated_at), never the calendar date; --datum overrides that
 * day (for example to check yesterday's export against today's entries).
 * Exit 0: every due expectation is erfüllt or abgelaufen. Exit 1: at least one is nicht erfüllt or
 * nicht messbar (a missing field or an unloadable board file is never counted as erfüllt), or a held
 * reporting currency is past its deadline (index.json coverage.reporting_ccy_held, Karl's alarm, independent
 * of the entries, which expire after 7 days while a hold does not). Exit 2:
 * index.json could not be loaded, or the expectation file or --datum is invalid.
 *
 * Entry: {id, pr, gueltigAb, gueltigBis?, grund, board, op, feld?, ticker | name | zaehle, track?,
 *         wert?, min?, max?, toleranz?, muster?, gruppe?}
 *   board  export file without .json ("full/semiconductors", "rule40/overview", "quality/materials",
 *          "filter/universum", "overview") or "any" (all full/<branch> boards of index.json; the row
 *          must then exist exactly once across them).
 *   ticker | name  selects exactly one row (track narrows it); 0 or several rows fail a value check.
 *   zaehle  instead of a row: the measured value is the number of rows whose feld equals or contains it
 *          (a text counts as a fragment of the row's text, or of any element when feld is a list; numbers and booleans equal only).
 *          A text token must be unique as a fragment: it also counts every row whose text merely contains it
 *          (a token "AB" counts "AB" and "ABC"), so pick one that no other value of the field contains.
 *          A row whose feld is absent makes the count nicht messbar, unless the entry sets optional: true,
 *          for a field the export carries only on some rows (ffoReason, revGrowthReason). Then such a row
 *          does not count, but a field that is gone from every row stays nicht messbar.
 *   op     between (min..max) | eq (wert, numeric ± toleranz) | null | notNull | contains (wert as
 *          substring or muster as regex, on a string or any element of an array) | absent | present (row).
 *   gruppe entries sharing it form one expectation (name must not be another entry's id): erfüllt if any
 *          member is erfüllt; abgelaufen only if every member is abgelaufen; else nicht messbar if any
 *          member is, else nicht erfüllt. Give all members the same gueltigBis so the group expires whole.
 *   gueltigAb  first data day the effect is live; later entries are listed as noch nicht fällig.
 *   gueltigBis after it the entry is only reported as abgelaufen, never failed (set it on drifting values
 *          such as rank, market-cap, score or growth ranges).
 *
 * Tolerance rule, one for all entries (written 30.10.2026; older entries keep their ranges until they expire).
 * The script adds no slack of its own: it compares against exactly what the entry states.
 *   Fixed states (null, notNull, absent, present, a text or code, a count that must stay 0): no tolerance.
 *   Drifting numbers (rank, market cap, score, growth, a row count): op between, min/max = the value measured
 *          on the reference day ± 20 %, at least ± 1, and narrower only where the old wrong value or a failure named
 *          with its measured value in grund would otherwise lie inside. gueltigBis at most 7 days after gueltigAb; a
 *          renewal recentres on the day it is renewed.
 *   grund  quotes a number only with the day it was measured, so it never reads as today's value.
 */
const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('../lib/atomic-write.js');
const { germanBoards } = require('./tagesdifferenz.js');
const { fristen } = require('../lib/handtabellen-fristen.js');
const { abbruchFristen } = require('../lib/ausfall-fristen.js');
const { dividendenZwillinge } = require('../lib/dividenden-zwillinge.js');
const { SHARES_TABLE_PATH: SHARES_TABLE } = require('../lib/ads-hand-table.js');

const DEFAULT_EXPORT = 'https://raw.githubusercontent.com/Karlryl/screener-data/gh-pages/outputs/findash-export/v1';
const DEFAULT_ERWARTUNGEN = path.join(__dirname, '..', 'data-health', 'erwartungen.json');
const OPS = ['between', 'eq', 'null', 'notNull', 'absent', 'present', 'contains'];
const ROW_OPS = ['absent', 'present'];
// filter/universum.json and filter/bewertung.json omit null-valued keys by contract (docs/findash-export-v1.md 17 "an
// absent key means null", 17.1 "Absent means unknown"; both validators refuse a null value); there a key that some row
// carries is null where it is absent. Everywhere else absent = nicht messbar.
const NULL_DROPPED = new Set(['filter/universum', 'filter/bewertung']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MISSING = Symbol('missing');
const ERFUELLT = 'erfüllt', NICHT = 'nicht erfüllt', NM = 'nicht messbar', ABGELAUFEN = 'abgelaufen';

/** @param {string} iso Timestamp. @returns {string} Its date in Europe/Berlin (YYYY-MM-DD). */
const berlinDay = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date(iso));

/**
 * Lazy, cached loader: each export file is read or fetched at most once.
 * @param {string} base Local export directory or http(s) base URL of findash-export/v1.
 * @returns {(rel: string) => Promise<object>} Parsed JSON per relative path.
 */
function loader(base) {
  const cache = new Map();
  const remote = /^https?:\/\//.test(base);
  const read = async rel => {
    if (!remote) return fs.readFileSync(path.join(base, rel), 'utf8');
    const res = await fetch(base.replace(/\/$/, '') + '/' + rel, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`${rel}: HTTP ${res.status}`);
    return res.text();
  };
  return rel => {
    if (!cache.has(rel)) cache.set(rel, read(rel).then(JSON.parse));
    return cache.get(rel);
  };
}

/**
 * Reads the expectation file plus every *.json of the directory next to it (same path without .json), the file first.
 * @param {string} file Path of the main expectation file (must exist).
 * @returns {object[]} All entries concatenated, not yet validated.
 */
function loadErwartungen(file) {
  const parse = f => {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (err) { throw new Error(`${path.basename(f)}: ${err.message}`); }
  };
  const dir = file.replace(/\.json$/i, '');
  const extra = dir !== file && fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort() : [];
  const list = [], owner = new Map();
  for (const [f, name] of [[file, path.basename(file)], ...extra.map(n => [path.join(dir, n), `${path.basename(dir)}/${n}`])]) {
    const part = parse(f);
    if (!Array.isArray(part)) throw new Error(`${name}: Erwartungsdatei ist kein Array`);
    for (const x of part) {
      const id = x && x.id;
      if (typeof id !== 'string') { list.push(x); continue; } // validate() names the entry
      if (owner.has(id) && owner.get(id) !== name) throw new Error(`Erwartung ${id}: id doppelt (${owner.get(id)} und ${name})`);
      owner.set(id, name); // a duplicate inside one file is left to validate()
      list.push(x);
    }
  }
  return list;
}

/**
 * Validates the hand-edited expectation file; throws with the entry id on the first problem.
 * @param {unknown} list Parsed erwartungen.json.
 * @returns {object[]} The same entries.
 */
function validate(list) {
  if (!Array.isArray(list)) throw new Error('Erwartungsdatei ist kein Array');
  if (!list.length) throw new Error('Erwartungsdatei ist leer');
  const ids = new Set(list.map(e => e && e.id));
  for (const e of list) if (e && e.gruppe !== undefined && ids.has(e.gruppe)) throw new Error(`Erwartung ${e.id}: gruppe ${e.gruppe} ist zugleich die id einer Erwartung`);
  ids.clear();
  for (const e of list) {
    const bad = msg => { throw new Error(`Erwartung ${e && e.id}: ${msg}`); };
    if (!e || typeof e.id !== 'string' || !e.id) bad('id fehlt');
    if (ids.has(e.id)) bad('id doppelt');
    ids.add(e.id);
    if (!Number.isInteger(e.pr)) bad('pr fehlt');
    if (!DATE.test(e.gueltigAb || '')) bad('gueltigAb fehlt');
    if (e.gueltigBis !== undefined && !(DATE.test(e.gueltigBis) && e.gueltigBis >= e.gueltigAb)) bad('gueltigBis ungültig oder vor gueltigAb');
    if (typeof e.grund !== 'string' || !e.grund.trim()) bad('grund fehlt');
    if (typeof e.board !== 'string' || !e.board || e.board.endsWith('.json')) bad('board fehlt oder endet auf .json');
    if (!OPS.includes(e.op)) bad('op unbekannt: ' + e.op);
    const selectors = ['ticker', 'name', 'zaehle'].filter(k => e[k] !== undefined);
    if (selectors.length !== 1) bad('genau eines von ticker, name, zaehle nötig');
    if (typeof e.zaehle === 'string' && !e.zaehle.trim()) bad('zaehle darf kein leerer Text sein (er wäre Fragment jeder Zeile)');
    if (e.zaehle !== undefined && !['between', 'eq'].includes(e.op)) bad('zaehle nur mit between oder eq');
    if (e.zaehle !== undefined && e.track !== undefined) bad('zaehle zählt alle Zeilen, track ist dort nicht erlaubt');
    if (e.optional !== undefined && (e.optional !== true || e.zaehle === undefined)) bad('optional nur als true und nur mit zaehle');
    if (!ROW_OPS.includes(e.op) && (typeof e.feld !== 'string' || !e.feld)) bad('feld fehlt');
    if (e.op === 'between' && !(Number.isFinite(e.min) && Number.isFinite(e.max) && e.min <= e.max)) bad('min/max ungültig');
    if (e.op === 'eq' && !Object.hasOwn(e, 'wert')) bad('wert fehlt');
    if (e.toleranz !== undefined && !(Number.isFinite(e.toleranz) && e.toleranz >= 0 && typeof e.wert === 'number')) bad('toleranz ungültig');
    if (e.op === 'contains') {
      if (typeof e.muster === 'string' && e.muster) new RegExp(e.muster);
      else if (typeof e.wert !== 'string' || !e.wert || e.muster !== undefined) bad('contains braucht einen nicht leeren wert oder ein nicht leeres muster');
    }
  }
  return list;
}

/** @param {object} file Parsed export file. @param {string} rel Its name. @returns {object[]} Board tracks or flat rows. */
function rowsOf(file, rel) {
  // W21: a split export keeps small caps in lists of their own; without them `absent` would pass falsely.
  const lists = ['profitable', 'unprofitable', 'rows', 'profitableSmallcap', 'unprofitableSmallcap', 'rowsSmallcap'].filter(k => Array.isArray(file && file[k]));
  if (!lists.length) throw new Error(`${rel}: keine Zeilenliste`);
  return lists.flatMap(k => file[k]);
}

const keySets = new WeakMap();
const fileHasKey = (rows, k) => {
  if (!keySets.has(rows)) keySets.set(rows, new Set(rows.flatMap(r => Object.keys(r))));
  return keySets.get(rows).has(k);
};

/** Reads a dot path; MISSING when a key is absent (null-dropping files: null if another row has the key; fcfMarginPct: null
 * where the row names fcfMarginReason instead, the card contract in docs/findash-export-v1.md section 3). */
function read(row, feld, rows, rel) {
  if (feld === 'fcfMarginPct' && !Object.hasOwn(row, feld) && typeof row.fcfMarginReason === 'string') return null;
  let v = row;
  for (const k of feld.split('.')) {
    if (v === null || typeof v !== 'object' || !Object.hasOwn(v, k)) {
      // ponytail: "some row carries the key" stands in for the writer's key list, catches typos without duplicating it
      return NULL_DROPPED.has(rel) && !feld.includes('.') && fileHasKey(rows, feld) ? null : MISSING;
    }
    v = v[k];
  }
  return v;
}

/** @returns {boolean} Whether the measured value satisfies the entry's op. */
function holds(e, v) {
  switch (e.op) {
    case 'between': return typeof v === 'number' && v >= e.min && v <= e.max;
    case 'eq': return typeof v === 'number' && typeof e.wert === 'number' ? Math.abs(v - e.wert) <= (e.toleranz || 0) : v === e.wert;
    case 'null': return v === null;
    case 'notNull': return v !== null;
    case 'contains': {
      const re = typeof e.muster === 'string' ? new RegExp(e.muster) : null;
      return (Array.isArray(v) ? v : [v]).some(s => typeof s === 'string' && (re ? re.test(s) : s.includes(e.wert)));
    }
    default: throw new Error('op ' + e.op);
  }
}

/**
 * Measures one entry against the export.
 * @returns {Promise<{urteil: string, gemessen: unknown}>}
 */
async function measure(e, load, index) {
  const files = e.board === 'any' ? index.branches.map(b => 'full/' + b) : [e.board];
  const perFile = [];
  for (const rel of files) {
    // A missing or broken board file makes only its own checks nicht messbar; index.json is the only hard stop.
    try { perFile.push({ rel, rows: rowsOf(await load(rel + '.json'), rel) }); }
    catch (err) { return { urteil: NM, gemessen: `Datei ${rel}.json nicht ladbar (${err.message})` }; }
  }
  if (e.zaehle !== undefined) {
    const all = perFile.flatMap(({ rel, rows }) => rows.map(r => read(r, e.feld, rows, rel)));
    const values = all.filter(v => v !== MISSING);
    if (!values.length) return { urteil: NM, gemessen: `Feld ${e.feld} fehlt` };
    // P282: an unknown value must not leave the base; a column that fails on some rows would read as a clean count.
    if (values.length < all.length && e.optional !== true) return { urteil: NM, gemessen: `Feld ${e.feld} fehlt an ${all.length - values.length} von ${all.length} Zeilen` };
    // A text entry counts as a fragment (the export carries whole sentences, often with a date); numbers and booleans stay exact.
    const hit = x => (typeof e.zaehle === 'string' && typeof x === 'string' ? x.includes(e.zaehle) : x === e.zaehle);
    const n = values.filter(v => (Array.isArray(v) ? v.some(hit) : hit(v))).length;
    return { urteil: holds(e, n) ? ERFUELLT : NICHT, gemessen: n };
  }
  const hits = [];
  for (const { rel, rows } of perFile) {
    for (const r of rows) {
      const same = e.ticker !== undefined ? (r.ticker ?? r.t) === e.ticker : (r.name ?? r.n) === e.name;
      if (same && (e.track === undefined || r.track === e.track)) hits.push({ rel, rows, r });
    }
  }
  if (e.op === 'absent') return { urteil: hits.length ? NICHT : ERFUELLT, gemessen: hits.length ? `${hits.length} Zeile(n)` : 'keine Zeile' };
  if (e.op === 'present') return { urteil: hits.length ? ERFUELLT : NICHT, gemessen: hits.length ? `${hits.length} Zeile(n)` : 'keine Zeile' };
  if (hits.length !== 1) return { urteil: NICHT, gemessen: hits.length ? `${hits.length} Zeilen statt einer` : 'keine Zeile' };
  const { rel, rows, r } = hits[0];
  const v = read(r, e.feld, rows, rel);
  if (v === MISSING) return { urteil: NM, gemessen: `Feld ${e.feld} fehlt` };
  // A long hint list shows only the element that matched.
  const shown = e.op === 'contains' && Array.isArray(v) ? (v.find(s => holds(e, s)) ?? v) : v;
  return { urteil: holds(e, v) ? ERFUELLT : NICHT, gemessen: shown };
}

// German labels for the "Erwartung" column; the raw field name follows in parentheses, unknown fields stay raw.
// rk and mc are the filter feed's short keys for rank and marketCap (docs/findash-export-v1.md).
const LABELS = { rank: 'Rang', rk: 'Rang', score: 'Score', marketCap: 'Börsenwert', mc: 'Börsenwert',
  revGrowthYoYPct: 'Umsatzwachstum zum Vorjahr', rankGrund: 'Rang-Grund', mcapBand: 'Größenband',
  r40Ebitda: 'Rule-of-40-Wert mit EBITDA', financialDataReasons: 'Datenhinweise', aus: 'Ausschluss- oder Warncode',
  revGrowthBasis: 'Basis des Umsatzwachstums', revGrowthPeriodEnd: 'Periodenende des Umsatzwachstums',
  revGrowthReason: 'Grund für leeres Umsatzwachstum', 'g31Hinweis.code': 'Prüfhinweis zum Umsatzwachstum',
  'ffoReason.code': 'Grund für leere FFO-Näherung' };
const label = f => (Object.hasOwn(LABELS, f) ? `${LABELS[f]} (${f})` : f);
const UNITS = { marketCap: ' USD', mc: ' USD', revGrowthYoYPct: ' %' }; // market caps are always USD by contract
const unitOf = e => (e.zaehle === undefined && Object.hasOwn(UNITS, e.feld) ? UNITS[e.feld] : '');
// Boards by their German name alone (the name maps back to one file); an unknown board stays raw.
const BOARDS = { any: 'alle Vollboards', 'filter/universum': 'Filter-Universum', 'rule40/overview': 'Rule of 40', survival: germanBoards.survival };
for (const b of Object.keys(germanBoards)) {
  if (b === 'survival') continue;
  BOARDS['full/' + b] = germanBoards[b];
  BOARDS['quality/' + b] = 'Qualität ' + germanBoards[b];
}
const TRACKS = { profitable: 'profitabel', unprofitable: 'nicht profitabel' };
const named = (map, k) => (Object.hasOwn(map, k) ? map[k] : k);
const fmtNum = (v, unit = '') => (Math.abs(v) >= 1e9
  ? (v / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 2 }) + ' Mrd.'
  : v.toLocaleString('de-DE', { maximumFractionDigits: 2 })) + unit;
/** German display of a measured value; unit is appended to numbers. */
function fmt(v, unit = '') {
  if (v === null) return 'leer';
  if (typeof v === 'number') return fmtNum(v, unit);
  if (Array.isArray(v)) return v.map(x => fmt(x, unit)).join(' / ');
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}
function describe(e) {
  const who = e.ticker ?? (e.name !== undefined ? `„${e.name}“`
    : `Zeilen mit ${label(e.feld)} ${typeof e.zaehle === 'string' ? `enthält „${e.zaehle}“` : '= ' + e.zaehle}`);
  const where = named(BOARDS, e.board) + (e.track ? ' ' + named(TRACKS, e.track) : '');
  const feld = e.zaehle !== undefined ? 'Anzahl' : label(e.feld);
  const unit = unitOf(e);
  const what = {
    between: () => `${feld} zwischen ${fmtNum(e.min, unit)} und ${fmtNum(e.max, unit)}`,
    eq: () => `${feld} = ${fmt(e.wert, unit)}${e.toleranz ? ' ± ' + fmtNum(e.toleranz, unit) : ''}`,
    null: () => `${feld} leer`,
    notNull: () => `${feld} belegt`,
    contains: () => `${feld} enthält ${e.muster !== undefined ? 'Muster /' + e.muster + '/' : '„' + e.wert + '“'}`,
    absent: () => 'Zeile fehlt',
    present: () => 'Zeile vorhanden',
  }[e.op]();
  return `${who} · ${where} · ${what}`;
}
const cell = s => String(s).replace(/\|/g, '\\|').replace(/\s+/g, ' ');

/**
 * Evaluates every due expectation.
 * @param {{exportBase: string, erwartungen: string, datum?: string}} opts datum overrides the export's data day.
 * @returns {Promise<{code: number, lines: string[], report: object|null}>}
 */
async function run({ exportBase, erwartungen, datum: override, tabelle }) {
  if (override !== undefined && !DATE.test(override)) return { code: 2, lines: ['--datum muss YYYY-MM-DD sein: ' + override], report: null };
  // The canary's deadlines count from today, not from the export day: when a run stands still, the export day stands still too.
  // They are named on every path, also when the export cannot be loaded.
  let abbruch;
  try { abbruch = abbruchFristen(override ?? berlinDay(new Date())).zeilen; }
  catch (err) { abbruch = [`Hinweis: Die Abbruchfristen sind nicht prüfbar (${err.message}); das ist keine Entwarnung.`]; }
  let list;
  try {
    list = validate(loadErwartungen(erwartungen));
  } catch (err) {
    return { code: 2, lines: ['Erwartungsdatei nicht prüfbar: ' + err.message, ...abbruch], report: null };
  }
  const load = loader(exportBase);
  let index;
  try {
    index = await load('index.json');
    if (!Array.isArray(index.branches) || !index.branches.length) throw new Error('index.json ohne branches');
    if (!Number.isFinite(Date.parse(index.generated_at))) throw new Error('index.json ohne generated_at');
  } catch (err) {
    return { code: 2, lines: ['Export nicht ladbar: ' + err.message, ...abbruch], report: null };
  }
  const exportDay = berlinDay(index.generated_at);
  const datum = override ?? exportDay;
  const due = list.filter(e => e.gueltigAb <= datum);
  const later = list.filter(e => e.gueltigAb > datum);
  const checks = new Map(); // gruppe (or id) -> member results, in file order
  for (const e of due) {
    const res = e.gueltigBis !== undefined && datum > e.gueltigBis ? { urteil: ABGELAUFEN, gemessen: 'nicht gemessen' } : await measure(e, load, index);
    const key = e.gruppe ?? e.id;
    if (!checks.has(key)) checks.set(key, []);
    checks.get(key).push({ e, ...res });
  }
  const results = [...checks.values()].map(members => {
    const u = members.map(m => m.urteil);
    // An expired member never decides the group: a live member that fails still fails it.
    const urteil = u.includes(ERFUELLT) ? ERFUELLT : u.every(x => x === ABGELAUFEN) ? ABGELAUFEN : u.includes(NM) ? NM : NICHT;
    return { id: members.map(m => m.e.id).join(' + '), pr: members[0].e.pr, urteil, members };
  });
  const count = u => results.filter(r => r.urteil === u).length;
  const laterChecks = new Set(later.map(e => e.gruppe ?? e.id)).size; // counted like results: a group is one
  // undefined: an export without the coverage block says nothing. null: the run itself did not know, no all-clear.
  const heldRaw = index.coverage === undefined ? undefined : Array.isArray(index.coverage?.reporting_ccy_held) ? index.coverage.reporting_ccy_held : null;
  const held = heldRaw || [];
  const heldLine = r => `${r.overdue ? 'ALARM an Karl, Frist überschritten. ' : 'Warnung. '}Berichtswährung von ${r.ticker} nicht bestätigt (${r.type === 'conflict' ? 'Widerspruch des Anbieters' : 'neue Periode'}): Die Abschlusszahlen stehen leer, die Boards laufen weiter. Zuständig ${r.owner}, seit ${r.firstSeen}, Prüfung bis ${r.pruefungBis}.`;
  const lines = [
    ...held.filter(r => r.overdue).map(heldLine),
    ...held.filter(r => !r.overdue).map(heldLine),
    // An exit 0 that checked nothing (nothing due, or every due entry expired) must not read like a green result.
    ...(results.length ? [] : [`Hinweis: Export vom ${exportDay}, keine Erwartung fällig; das ist kein Prüfergebnis.`]),
    ...(results.length && count(ABGELAUFEN) === results.length ? [`Hinweis: Export vom ${exportDay}, alle fälligen Erwartungen sind abgelaufen; das ist kein Prüfergebnis.`] : []),
    `${count(ERFUELLT)} von ${results.length} Erwartungen erfüllt, ${count(NICHT)} nicht erfüllt, ${count(NM)} nicht messbar, ` +
      `${count(ABGELAUFEN)} abgelaufen; ${laterChecks} noch nicht fällig (Export vom ${index.generated_at}, Datentag ${exportDay}` +
      (override !== undefined && override !== exportDay ? `, geprüft wie am ${override} per --datum` : '') + ').',
    ...(heldRaw === null ? ['Hinweis: Ob Firmen wegen einer unbestätigten Berichtswährung gehalten sind, ist für diesen Export unbekannt; das ist keine Entwarnung.'] : []),
    // Codex R09: a filled list from a partial run names only the shards that arrived; never read like a complete list.
    ...(held.length && index.coverage?.manifest_partial === true ? ['Hinweis: Ein Teil des Datenlaufs fehlte oder brach ab; weitere Firmen mit unbestätigter Berichtswährung können unbekannt sein, auch überfällige. Das ist keine Entwarnung.'] : []),
  ];
  // Report only, never the exit code: deadlines of the share-count hand table and dividend yields that differ between
  // listings of one firm. A missing filter feed or table says so; it is no all-clear.
  const reports = { fristen: null, dividenden: null };
  const notice = (what, err) => lines.push(`Hinweis: ${what} nicht prüfbar (${err.message}); das ist keine Entwarnung.`);
  lines.push(...abbruch);
  let universum = null;
  try { const rows = (await load('filter/universum.json')).rows; if (!Array.isArray(rows)) throw new Error('filter/universum.json ohne rows'); universum = rows; }
  catch (err) { notice('Die Fristen der Handtabelle der Aktienzahlen und die Dividendenrenditen der Zwillingsnotierungen sind', err); }
  if (universum) {
    try {
      reports.fristen = fristen({ tabelle: tabelle ?? JSON.parse(fs.readFileSync(SHARES_TABLE, 'utf8')), universum, datum });
      lines.push(...reports.fristen.zeilen);
    } catch (err) { notice('Die Fristen der Handtabelle der Aktienzahlen sind', err); }
    try { lines.push(...require('../lib/mcap-class-sum.js').reviewLines(datum)); } // P1: deadlines of the class-sum share counts
    catch (err) { notice('Die Fristen der Klassensumme sind', err); }
    try {
      reports.dividenden = dividendenZwillinge({ universum });
      lines.push(...reports.dividenden.zeilen);
    } catch (err) { notice('Die Dividendenrenditen der Zwillingsnotierungen sind', err); }
  }
  const fristReport = reports.fristen;
  lines.push('', '| Erwartung | gemessen | Urteil | Grund |', '|---|---|---|---|');
  for (const r of results) {
    lines.push(`| ${cell(`PR ${r.pr}: ` + r.members.map(m => describe(m.e)).join(' oder '))} | ${cell(r.members.map(m => fmt(m.gemessen, unitOf(m.e))).join(' / '))} | ${r.urteil} | ${cell(r.members[0].e.grund)} |`);
  }
  if (later.length) lines.push('', 'Noch nicht fällig: ' + later.map(e => `${e.id} (ab ${e.gueltigAb})`).join(', '));
  const report = {
    datum, datentag: exportDay, export: exportBase, exportGeneratedAt: index.generated_at,
    zusammenfassung: { erfuellt: count(ERFUELLT), nichtErfuellt: count(NICHT), nichtMessbar: count(NM), abgelaufen: count(ABGELAUFEN), nochNichtFaellig: laterChecks },
    ergebnisse: results.map(r => ({ id: r.id, pr: r.pr, urteil: r.urteil, teile: r.members.map(m => ({ id: m.e.id, urteil: m.urteil, gemessen: m.gemessen })) })),
    nochNichtFaellig: later.map(e => e.id),
    berichtswaehrungGehalten: heldRaw ?? null,
    berichtswaehrungTeillauf: typeof index.coverage?.manifest_partial === 'boolean' ? index.coverage.manifest_partial : null,
    dividendenZwillinge: reports.dividenden && { firmen: reports.dividenden.firmen, mitBoard: reports.dividenden.mitBoard },
    handtabellenFristen: fristReport && { faellt: fristReport.faellt.map(f => ({ ticker: f.ticker, reviewBy: f.reviewBy })), leerVorFrist: fristReport.leerVorFrist, ungueltig: fristReport.ungueltig },
  };
  const ok = results.every(r => r.urteil === ERFUELLT || r.urteil === ABGELAUFEN) && !held.some(r => r.overdue);
  return { code: ok ? 0 : 1, lines, report };
}

async function main(argv) {
  const at = flag => { const i = argv.indexOf(flag); return i >= 0 ? (argv[i + 1] ?? '') : undefined; };
  const opts = {
    exportBase: at('--export') || DEFAULT_EXPORT,
    erwartungen: path.resolve(at('--erwartungen') || DEFAULT_ERWARTUNGEN),
    datum: at('--datum'),
  };
  const out = at('--out') && path.resolve(at('--out'));
  const inside = (dir, p) => { const r = path.relative(dir, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
  // The report is the only write: never onto the expectation file or into a local export tree.
  const erwDir = opts.erwartungen.replace(/\.json$/i, '');
  if (out && (out === opts.erwartungen || (erwDir !== opts.erwartungen && inside(erwDir, out)) || (!/^https?:\/\//.test(opts.exportBase) && inside(path.resolve(opts.exportBase), out)))) {
    console.log('--out zeigt auf die Erwartungsdatei oder in den Export: ' + out);
    return 2;
  }
  const { code, lines, report } = await run(opts);
  console.log(lines.join('\n'));
  if (out && report) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    writeJsonAtomic(out, report, { indent: 2 });
  }
  return code;
}

if (require.main === module) main(process.argv.slice(2)).then(code => { process.exitCode = code; });
module.exports = { run, validate, loadErwartungen, main };

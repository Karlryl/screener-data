'use strict';
/**
 * lib/annual-report-readings.js: the board of a firm from two independent readings of its annual report (W17 step 5c, shadow).
 *
 * A reading puts every revenue row of the filing on a board, or names the main product when no split helps. The board is never
 * taken from the reader's word alone: boardOfReading() adds the rows up. Only two readings that agree give a board, and a
 * documented objection takes it away again. Every doubt ends in "open", never in a board.
 */
const { createHash } = require('node:crypto');
const { BOARDS } = require('./sic-release.js');

const EXCLUSIONS = Object.freeze(['telecom', 'bank', 'lender', 'insurer', 'mortgage-trust', 'investment-vehicle']);
const MIN_LEAD = 0.1, MIN_SURE = 60, ROUNDING = 0.02, EPS = 1e-9, MAX_WORDS = 30;
const known = (x) => BOARDS.includes(x) || EXCLUSIONS.includes(x);
const open = (why) => ({ board: null, exclusion: null, why });
const text = (x) => typeof x === 'string' && x.trim() !== '' && x === x.trim();
const isDay = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x)) && new Date(x).toISOString().startsWith(x);

/**
 * What one reading says by the written rule (docs/w17/board-criteria.md).
 * @param {{main: string, sure: number, basis: string, rows: Array<[string, number, string]>}} reading rows: name, share of revenue, board,
 *   exclusion or "none".
 * @param {boolean} [secondSplit] The rows left out are the same revenue printed a second time; shown for this firm by an entry under `secondSplits`.
 * @returns {{board: string|null, exclusion: string|null, why: string}} Both null when the reading leaves the firm open.
 */
function boardOfReading({ main, sure, basis, rows }, secondSplit = false) {
  const answer = (why) => (EXCLUSIONS.includes(main) ? { board: null, exclusion: main, why } : { board: main, exclusion: null, why });
  if (main === 'unclear') return open('reader-open');
  if (sure < MIN_SURE) return open('reader-below-60-percent');
  if (basis === 'description') return answer('description');
  const sums = new Map();
  let placed = 0, unplaced = 0;
  for (const [, share, on] of rows) {
    if (on === 'none') unplaced += Math.max(0, share);
    else { sums.set(on, (sums.get(on) || 0) + share); placed += share; }
  }
  if (!sums.size) return open('no-row-placed');
  const [first, second] = [...sums].sort((a, b) => b[1] - a[1]);
  if (first[0] !== main) return open('rows-and-reader-differ');
  // Net interest has to be more than all other income together, not only more than the next row (docs/w17/board-criteria.md, version 2).
  if (['bank', 'lender'].includes(main) && 2 * first[1] - Math.max(1, placed + unplaced) < MIN_LEAD - EPS) return open('interest-not-above-all-other-income');
  const excluded = [...sums].reduce((n, [on, share]) => n + (EXCLUSIONS.includes(on) ? share : 0), 0);
  if (!EXCLUSIONS.includes(main) && excluded > 0 && excluded >= first[1]) return open('exclusions-together-larger');
  // Rows of more than the whole revenue overlap. Which ones is unknown, so the winner may be the one counted twice.
  const overlap = placed > 1 + ROUNDING ? placed - 1 : 0, lead = first[1] - (second ? second[1] : 0) - overlap;
  if (lead < MIN_LEAD - EPS) return open(overlap ? 'rows-overlap' : 'lead-below-10-points');
  // The exclusions count together, so together they can also be the one that catches up.
  const room = EXCLUSIONS.includes(main) ? lead : Math.min(lead, first[1] - excluded - overlap);
  // Filers print the same revenue twice, by product and again as "Product" and "Service". Sums alone do not prove that (the placed rows can overlap and
  // happen to add up to the whole), so somebody has to have checked the firm. A rest as large as the lead could make a tie, and a tie has no winner.
  const twice = secondSplit && Math.abs(placed - 1) <= ROUNDING + EPS && unplaced >= 1 - ROUNDING - EPS;
  if (Math.max(twice ? 0 : unplaced, 1 - placed) >= room - EPS) return open('unplaced-revenue-could-change-it');
  return answer(first[1] < 0.5 ? 'plurality' : 'rows');
}

/**
 * Both readings of a firm together. An exclusion only one reader sees is no board either.
 * @param {object[]} readers Exactly two readings, see boardOfReading().
 * @param {boolean} [secondSplit] See boardOfReading().
 * @returns {{board: string|null, state: 'agreed'|'excluded'|'open', reason: string}} reason: the exclusion, or why the firm stays open;
 *   for a board "both-readers", with "plurality" when it carries less than half of the revenue.
 */
function resultOf(readers, secondSplit = false) {
  if (readers.length !== 2 || readers[0].reader === readers[1].reader) throw new Error('annual report readings: two different readers needed');
  const [a, b] = readers.map((r) => boardOfReading(r, secondSplit)), left = [a, b].filter((x) => !x.board && !x.exclusion);
  if (left.length) return { board: null, state: 'open', reason: [...new Set(left.map((x) => x.why))].sort().join(' and ') };
  if (a.exclusion && a.exclusion === b.exclusion) return { board: null, state: 'excluded', reason: a.exclusion };
  if (a.board && a.board === b.board) return { board: a.board, state: 'agreed', reason: 'both-readers' + ([a, b].some((x) => x.why === 'plurality') ? ', plurality' : '') };
  return { board: null, state: 'open', reason: 'readers-differ' };
}

function checkReader(r, at) {
  if (!text(r.reader) || !text(r.passage) || !text(r.why) || r.passage.split(/\s+/).length > MAX_WORDS) throw new Error(at + 'reader, passage or reason');
  if (!Number.isInteger(r.sure) || r.sure < 0 || r.sure > 100 || (r.main !== 'unclear' && !known(r.main))) throw new Error(at + 'answer ' + r.main);
  if (!['product', 'segment', 'description'].includes(r.basis) || !Array.isArray(r.rows) || (r.basis === 'description') !== (r.rows.length === 0)) throw new Error(at + 'basis and rows');
  for (const [name, share, on] of r.rows) if (!text(name) || !Number.isFinite(share) || Math.abs(share) > 2 || (on !== 'none' && !known(on))) throw new Error(at + 'row ' + name);
  if (new Set(r.rows.map((x) => x[0])).size !== r.rows.length) throw new Error(at + 'a row twice');
}

/**
 * Reads the text of the file. JSON.parse keeps the last of two equal keys without a word, and a reading would be lost.
 * @param {string} source Text of configs/annual-report-readings.json. @returns {object} Its content. @throws {Error} When an object has a key twice.
 */
function parseReadings(source) {
  const file = JSON.parse(source), open = [], tokens = source.match(/"(?:[^"\\]|\\.)*"|[{}[\]:]/g);
  tokens.forEach((t, i) => {
    if (t === '{' || t === '[') open.push(new Set());
    else if (t === '}' || t === ']') open.pop();
    else if (t !== ':' && tokens[i + 1] === ':') {
      const key = JSON.parse(t), keys = open[open.length - 1];
      if (keys.has(key)) throw new Error('annual report readings: the key ' + key + ' stands twice');
      keys.add(key);
    }
  });
  return file;
}

/**
 * The mark of the rows that somebody checked as printed twice. An entry under `secondSplits` holds for this filing and these rows only.
 * @param {{accn: string, readers: object[]}} firm One firm of configs/annual-report-readings.json. @returns {string} Sixteen hex digits.
 */
const rowsMark = (firm) => createHash('sha256').update(JSON.stringify([firm.accn, firm.readers.map((r) => r.rows)])).digest('hex').slice(0, 16);

/**
 * Checks the whole file and returns the result per firm. Throws on anything a board could wrongly come from.
 * @param {object} file Content of configs/annual-report-readings.json or of configs/annual-report-readings-s9.json.
 * @returns {Map<string, {board: string|null, state: string, reason: string}>} By CIK.
 */
function indexReadings(file) {
  if (file?.schema !== 'annual-report-readings/v1' || file.criteria !== 'docs/w17/board-criteria.md' || !isDay(file.readOn)) throw new Error('annual report readings: schema, criteria or reading day');
  for (const part of ['firms', 'objections', 'secondSplits']) if (!file[part] || typeof file[part] !== 'object' || Array.isArray(file[part])) throw new Error('annual report readings: ' + part + ' missing');
  if (!Object.keys(file.firms).length) throw new Error('annual report readings: no firms');
  for (const part of ['objections', 'secondSplits']) for (const [cik, entry] of Object.entries(file[part])) if (!Object.hasOwn(file.firms, cik) || !text(part === 'secondSplits' ? entry?.why : entry)) throw new Error('annual report readings: ' + part + ' ' + cik + ' without firm or reason');
  const out = new Map();
  let copies = 0;
  for (const [cik, f] of Object.entries(file.firms)) {
    const at = 'annual report readings, ' + cik + ': ', folder = 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + String(f.accn).replace(/-/g, '') + '/';
    if (!/^\d{10}$/.test(cik) || !Number(cik) || !text(f.name)) throw new Error(at + 'no ten digit CIK or no name');
    if (!/^\d{10}-\d{2}-\d{6}$/.test(f.accn) || !String(f.url).startsWith(folder) || !/^[\w.-]+\.html?$/i.test(f.url.slice(folder.length))) throw new Error(at + 'link and filing do not belong together');
    if (!/^(10-KT?|20-F|40-F)(\/A)?$/.test(f.form) || !isDay(f.period) || f.period >= file.readOn) throw new Error(at + 'form or period');
    f.readers.forEach((r) => checkReader(r, at));
    const [a, b] = f.readers, same = (k) => JSON.stringify(a[k]) === JSON.stringify(b?.[k]);
    if (['main', 'sure', 'rows', 'passage', 'why'].every(same)) copies++;
    if (Object.hasOwn(file.secondSplits, cik) && file.secondSplits[cik].rows !== rowsMark(f)) throw new Error(at + 'the second split was checked with another filing or other rows; check again, then enter ' + rowsMark(f));
    const result = resultOf(f.readers, Object.hasOwn(file.secondSplits, cik));
    out.set(cik, Object.hasOwn(file.objections, cik) ? { board: null, state: 'open', reason: 'objection' } : result);
  }
  // Two short answers can match by chance (2 of 947 on 22.12.2026); more means that one reader copied the other.
  if (copies > out.size / 100) throw new Error('annual report readings: ' + copies + ' second readings are copies of the first');
  return out;
}

/**
 * The readings in the input format of the admission gate (lib/official-admission.js, option --readings).
 * An open firm must not look unread there: for the gate an industry code that decides alone would then give the board the objection took away. So it
 * is handed over with two readings that name no board. An exclusion that a reader named is an open question there and no finding, also where the rows do not carry it.
 * @param {object} file Content of configs/annual-report-readings.json.
 * @returns {object} By CIK: { openExclusion, readers: [{ reader, board, exclusion?, accn, passage }] }. The board is the computed one, never the word of the reader.
 */
function forAdmissionGate(file) {
  const results = indexReadings(file);
  return Object.fromEntries(Object.entries(file.firms).map(([cik, f]) => {
    const { state, reason } = results.get(cik), read = f.readers.map((r) => boardOfReading(r, Object.hasOwn(file.secondSplits, cik)));
    const readers = f.readers.map((r, i) => ({ reader: r.reader, board: state === 'agreed' || reason === 'readers-differ' ? read[i].board : null, ...(state === 'excluded' && { exclusion: reason }), accn: f.accn, passage: r.passage }));
    return [cik, { openExclusion: f.readers.find((r) => EXCLUSIONS.includes(r.main))?.main ?? null, readers }];
  }));
}

/**
 * Several files of readings as one input of the admission gate. Each file passes its own checks first.
 * A firm in two files: the reading of the newest filing counts, by the end of its period and, within one period, the amendment before the original.
 * Two readings of the same filing have to come to the same result; if they do not, or if nothing says which filing is newer, this throws.
 * An objection or a second split belongs to the reading it stands beside and goes with it; `replaced` names every reading that no longer counts.
 * @param {Array<[string, object]>} files Name and content of each file.
 * @returns {{readings: object, replaced: Array<{cik: string, file: string, accn: string, by: string}>}} readings as forAdmissionGate().
 */
function mergeForGate(files) {
  const kept = new Map(), replaced = [];
  for (const [name, file] of files) {
    let results, gate;
    try { results = indexReadings(file); gate = forAdmissionGate(file); } catch (e) { throw new Error(name + ': ' + e.message); }
    for (const [cik, firm] of Object.entries(file.firms)) {
      const now = { name, firm, result: results.get(cik), gate: gate[cik] }, had = kept.get(cik);
      if (!had) { kept.set(cik, now); continue; }
      const both = 'annual report readings, ' + cik + ' in ' + had.name + ' and in ' + name + ': ';
      if (had.firm.accn === firm.accn) {
        if (JSON.stringify(had.result) !== JSON.stringify(now.result)) throw new Error(both + 'two readings of ' + firm.accn + ' do not agree, ' + JSON.stringify(had.result) + ' and ' + JSON.stringify(now.result));
        continue;
      }
      const amended = (f) => Number(f.form.endsWith('/A')), later = firm.period.localeCompare(had.firm.period) || amended(firm) - amended(had.firm);
      if (!later) throw new Error(both + 'nothing says which is newer, ' + had.firm.accn + ' or ' + firm.accn);
      const [stays, goes] = later > 0 ? [now, had] : [had, now];
      kept.set(cik, stays); replaced.push({ cik, file: goes.name, accn: goes.firm.accn, by: stays.firm.accn });
    }
  }
  return { readings: Object.fromEntries([...kept].map(([cik, x]) => [cik, x.gate])), replaced };
}

module.exports = { EXCLUSIONS, boardOfReading, resultOf, parseReadings, rowsMark, indexReadings, forAdmissionGate, mergeForGate };

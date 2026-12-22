'use strict';
/**
 * lib/annual-report-readings.js: the board of a firm from two independent readings of its annual report (W17 step 5c, shadow).
 *
 * A reading puts every revenue row of the filing on a board, or names the main product when no split helps. The board is never
 * taken from the reader's word alone: boardOfReading() adds the rows up. Only two readings that agree give a board.
 */
const { BOARDS } = require('./sic-release.js');

const EXCLUSIONS = Object.freeze(['telecom', 'bank', 'lender', 'insurer', 'mortgage-trust', 'investment-vehicle']);
const MIN_LEAD = 0.1, MIN_SURE = 60, ROUNDING = 0.02;
const known = (x) => BOARDS.includes(x) || EXCLUSIONS.includes(x);
const open = (why) => ({ board: null, exclusion: null, why });

/**
 * What one reading says by the written rule (docs/w17/board-criteria.md).
 * @param {{main: string, sure: number, basis: string, rows: Array<[string, number, string]>}} reading rows: name, share of revenue, board,
 *   exclusion or "none".
 * @returns {{board: string|null, exclusion: string|null, why: string}} Both null when the reading leaves the firm open.
 */
function boardOfReading({ main, sure, basis, rows }) {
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
  const total = Math.max(1, placed), [first, second] = [...sums].sort((a, b) => b[1] - a[1]), lead = (first[1] - (second ? second[1] : 0)) / total;
  const rest = Math.max(unplaced, 1 - placed);
  if (first[0] !== main) return open('rows-and-reader-differ');
  if (second && lead < MIN_LEAD) return open('lead-below-10-points');
  if (second && rest >= ROUNDING && rest / total > lead) return open('unplaced-revenue-could-change-it');
  return answer(first[1] / total < 0.5 ? 'plurality' : 'rows');
}

/**
 * Both readings of a firm together. An exclusion only one reader sees is no board either.
 * @param {object[]} readers Exactly two readings, see boardOfReading().
 * @returns {{board: string|null, state: 'agreed'|'excluded'|'open', reason: string}} reason: the exclusion, or why the firm stays open.
 */
function resultOf(readers) {
  if (readers.length !== 2 || readers[0].reader === readers[1].reader) throw new Error('annual report readings: two different readers needed');
  const [a, b] = readers.map(boardOfReading), left = [a, b].filter((x) => !x.board && !x.exclusion);
  if (left.length) return { board: null, state: 'open', reason: [...new Set(left.map((x) => x.why))].sort().join(' and ') };
  if (a.exclusion && a.exclusion === b.exclusion) return { board: null, state: 'excluded', reason: a.exclusion };
  if (a.board && a.board === b.board) return { board: a.board, state: 'agreed', reason: 'both-readers' };
  return { board: null, state: 'open', reason: 'readers-differ' };
}

/**
 * Checks the whole file and returns the result per firm. Throws on anything a board could wrongly come from.
 * @param {object} file Content of configs/annual-report-readings.json.
 * @returns {Map<string, {board: string|null, state: string, reason: string}>} By CIK.
 */
function indexReadings(file) {
  if (file?.schema !== 'annual-report-readings/v1' || !file.criteria || !file.firms) throw new Error('annual report readings: schema, criteria or firms missing');
  const out = new Map();
  for (const [cik, f] of Object.entries(file.firms)) {
    const at = 'annual report readings, ' + cik + ': ', digits = String(f.accn).replace(/-/g, '');
    if (!/^\d{10}$/.test(cik)) throw new Error(at + 'no ten digit CIK');
    if (!/^\d{10}-\d{2}-\d{6}$/.test(f.accn) || !String(f.url).startsWith('https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + digits + '/')) throw new Error(at + 'link and filing do not belong together');
    if (!/^(10-KT?|20-F|40-F)(\/A)?$/.test(f.form) || !/^\d{4}-\d{2}-\d{2}$/.test(f.period)) throw new Error(at + 'form or period');
    for (const r of f.readers) {
      if (!r.reader || !r.passage || r.passage.split(/\s+/).length > 30) throw new Error(at + 'reader or passage');
      if (!(r.sure >= 0 && r.sure <= 100) || (r.main !== 'unclear' && !known(r.main))) throw new Error(at + 'answer ' + r.main);
      if (!['product', 'segment', 'description'].includes(r.basis) || (r.basis === 'description') !== (r.rows.length === 0)) throw new Error(at + 'basis and rows');
      for (const [name, share, on] of r.rows) if (!name || !Number.isFinite(share) || (on !== 'none' && !known(on))) throw new Error(at + 'row ' + name);
    }
    out.set(cik, resultOf(f.readers));
  }
  return out;
}

module.exports = { EXCLUSIONS, boardOfReading, resultOf, indexReadings };

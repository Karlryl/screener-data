'use strict';
/**
 * scripts/official-poison-run.js: the poison test of the official arm over all listings (W17 plan 4.8, number 2). SHADOW.
 *
 * Every value the vendor delivered is falsified in the stored snapshots, in memory only, and the records and boards are built again:
 * they have to be the same bytes. Here stands what may stay (ALLOWED) and what is a time mark of our own programs (STAMPS); the
 * field list the loader works with is not read, so that a mistake there shows. tests/official-poison.test.js does the same on a
 * fixture and with the emptying switched off.
 *
 * node scripts/official-poison-run.js <the options of scripts/official-snapshot-shadow.js without --frozen>
 * Exit 0 identical, 1 a difference or a failed run, 2 wrong arguments.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { officialSnapshot } = require('../lib/official-snapshot.js');
const { assemble, score, checkoutOf } = require('./official-snapshot-shadow.js');

// An empty block of estimates is an estimate too. Price with its time, currency and unit; price target, recommendation, number of analysts; estimates and their changes; forwardPE.
const ALLOWED = [/^price\.(?:regularMarketPrice|currency|currencyUnit|asOf)$/, /^marketCap\.regularMarketTime$/, /^meta\.(?:tradingCurrency(?:Original|Assumed)?|tradingFx(?:RateApplied|Missing)|fxRateSourceTrading|priceCurrency|stalePriceHold\.priceDay)$/,
  /^metrics\.(?:targetMeanPrice|targetMedianPrice|recommendationMean|recommendationKey|numberOfAnalystOpinions|forwardPE)(?:\.|$)/, /^external\.earningsHistory(?:\[\]\.epsEstimate)?$/,
  /^external\.estimateRevisions(?:\.|$)/, /^external\.revenueEstimates(?:\.[^.]+\.(?:avg|low|high|numberOfAnalysts))?$/];
// Written by our own pull, not delivered: when and how we fetched, whether our quality mark was computed, which kind of key.
const STAMPS = [/^_pullMode(?:At)?$/, /^_quality\.(?:computedAt|staleSincePriceOnly)$/, /^identifier\.primary$/, /^marketCap\.asOf$/, /^meta\.(?:asOf|fetchedAt|fundamentalsAsOf|fundamentalsTimeseries(?:ClockSource|FetchedAt)|_lampErrors|_lampErrorNames\[\])$/];
const DAY = /^\d{4}-\d{2}-\d{2}/;

/** A fixed number from 0 to 1 for a text. */
const share = (text) => crypto.createHash('sha256').update(text).digest().readUInt32BE(0) / 0xffffffff;
const shift = (text, days) => new Date(Date.parse(text.slice(0, 10) + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10) + text.slice(10);
const REMOVE = Symbol('remove');
const number = (fn) => (v, c) => (typeof v === 'number' ? fn(v, c) : v);

// How one value is falsified; c = { ticker, path, index, other }: other is the value another firm has at this place.
const VARIANTS = {
  removed: () => REMOVE,
  null: () => null,
  'factor-per-firm': number((v, c) => (v === 0 ? 1 : v) * (0.2 + 4 * share(c.ticker))),
  'sign-turned': number((v) => -v),
  'one-to-nine-percent': number((v, c) => v * (1 + (share(c.ticker + c.index) > 0.5 ? 1 : -1) * (0.01 + 0.08 * share(c.path + c.index)))),
  'dates-shifted': (v, c) => (typeof v === 'string' && DAY.test(v) ? shift(v, [-365, -91, -31, 31, 91][Math.floor(share(c.ticker + c.path) * 4.99)]) : v),
  'texts-swapped': (v, c) => (typeof v === 'boolean' ? !v : typeof v !== 'string' || DAY.test(v) ? v : typeof c.other === 'string' && c.other !== v ? c.other : 'swapped ' + v),
  'shares-times-ten': number((v, c) => (/shares/i.test(c.path) ? v * 10 : v)),
  'shares-by-ten': number((v, c) => (/shares/i.test(c.path) ? v / 10 : v)),
};
const VERDICT_FIELDS = ['financialDataIssue', 'fundamentalsIncomplete', 'opIncSource', 'annualRevNewerYear', 'ccyAmbiguous', 'fxConversionFailed'];
/** Every variant by name, the two for verdicts and the mixture included. */
const NAMES = [...Object.keys(VARIANTS), 'verdicts-set', 'verdicts-deleted', 'mixed'];

/**
 * A falsified copy of one stored snapshot.
 * @param {object} raw Stored snapshot; it is not changed.
 * @param {string} ticker Listing.
 * @param {string} name One of NAMES.
 * @param {object|null} donor Snapshot of another firm, for swapped texts.
 * @param {Object<string, number>} [reached] Counts the values changed per block.
 * @returns {object} The copy.
 */
function poison(raw, ticker, name, donor, reached = {}) {
  const kinds = Object.keys(VARIANTS);
  const walk = (node, other, at, index) => {
    const keys = node !== null && typeof node === 'object' ? Object.keys(node) : [];
    if (keys.length) {
      const list = Array.isArray(node), out = list ? [] : {};
      for (const k of keys) {
        const v = walk(node[k], other?.[k], list ? at + '[]' : at ? `${at}.${k}` : k, list ? k : index);
        if (v !== REMOVE) out[k] = v; else if (list) out[k] = null;
      }
      return out;
    }
    if (mayStay(at)) return node;
    if (/^verdicts/.test(name)) return node;
    const kind = name === 'mixed' ? kinds[Math.floor(share(ticker + at + index) * (kinds.length - 0.01))] : name;
    const v = VARIANTS[kind](node, { ticker, path: at, index, other });
    if (v !== node) { const block = at.split(/[.[]/)[0]; reached[block] = (reached[block] || 0) + 1; }
    return v;
  };
  const out = walk(raw, donor, '', '');
  if (name === 'verdicts-set' || name === 'mixed') {
    out.meta = { ...out.meta, financialDataIssue: { reason: 'poison' }, fundamentalsIncomplete: true, opIncSource: 'computed-margin', ccyAmbiguous: true, fxConversionFailed: true, country: 'China', region: 'CN', exchangeName: 'PNK',
      annualRevNewerYear: { end: '2026-11-30', revenue: 9e12, priorRevenue: 1e9, priorStored: 1e9 } };
    out.marketCap = { ...out.marketCap, missing: true }; out._quality = { ...out._quality, grade: 'D' }; out.poisonBlock = { a: 1 };
    out.officialRecord = 'poison'; out.marketCapLowerBound = { value: 9e12, currency: 'USD', priceDay: '2026-12-18', countDay: '2026-12-01', classes: [] }; out.listedSharesValue = { value: 9e12, currency: 'USD', label: 'poison', shares: 9e9, priceDay: '2026-12-18', countDay: '2026-12-01' };
    out.secAnnual = { annualOpInc: [9e9, -8e9, 7e9, -6e9, 5e9, -4e9], annualRev: [9e10, 2e10, 8e10, 1e10, 7e10, 1e10], annualAssets: [1e9, 1e9, 1e9], annualCurrentLiabilities: [1, 1, 1] };
    reached.verdicts = (reached.verdicts || 0) + 1;
  }
  if (name === 'verdicts-deleted') {
    for (const f of VERDICT_FIELDS) if (out.meta && f in out.meta) { delete out.meta[f]; reached.verdicts = (reached.verdicts || 0) + 1; }
    if (out._quality && 'grade' in out._quality) { delete out._quality.grade; reached.verdicts = (reached.verdicts || 0) + 1; }
    if (out.marketCap) delete out.marketCap.missing;
  }
  return out;
}

const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
/** The bytes of every file below a folder, as one hash per file. */
function filesOf(dir) {
  return Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath || e.path, e.name)).sort().map((f) => [path.relative(dir, f).split(path.sep).join('/'), sha(fs.readFileSync(f))]));
}

async function main(argv) {
  const names = { '--snapshots': 'snapshots', '--statements': 'statements', '--dates': 'dates', '--size': 'size', '--admission': 'admission', '--ciks': 'ciks', '--as-of': 'asOf', '--out': 'out', '--rounding': 'rounding', '--fx': 'fx' }, opt = {};
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || !argv[i + 1]) { console.error('usage: see the head of scripts/official-poison-run.js'); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (Object.values(names).some((k) => !opt[k] && !['rounding', 'fx'].includes(k)) || checkoutOf(opt.out)) { console.error('an option is missing, or --out lies inside a checkout'); return 2; }
  // One pass over the parts: every record is built from the stored snapshot and again from each falsified copy.
  const reached = Object.fromEntries(NAMES.map((n) => [n, {}])), differs = Object.fromEntries([...NAMES, 'no-snapshot'].map((n) => [n, []])), mixed = new Map(), none = new Map();
  let donor = null, listings = 0;
  const load = (raw, official) => {
    const clean = officialSnapshot(raw, official), bytes = JSON.stringify(clean.snapshot), ticker = official.listing?.ticker || official.size?.ticker || 'without-number-' + listings;
    for (const name of NAMES) {
      const { snapshot } = officialSnapshot(poison(raw, ticker, name, donor, reached[name]), official);
      if (JSON.stringify(snapshot) !== bytes) differs[name].push(ticker);
      if (name === 'mixed') mixed.set(ticker, snapshot);
    }
    none.set(ticker, officialSnapshot({}, official).snapshot);
    donor = raw; listings++;
    return clean;
  };
  const { records, input } = await assemble({ ...opt, load }), admitted = records.filter((r) => r.admitted), runs = {};
  for (const [name, of] of [['clean', (r) => r.snapshot], ['mixed', (r) => mixed.get(r.ticker)], ['no-snapshot', (r) => none.get(r.ticker)]]) {
    const out = path.join(opt.out, name); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
    const { rows } = score(admitted.map((r) => ({ ...r, snapshot: of(r) })), { asOf: opt.asOf, out, frozen: null });
    fs.writeFileSync(path.join(out, 'rows.json'), JSON.stringify(rows) + '\n');
    runs[name] = { files: filesOf(out), scored: rows.filter((r) => Number.isFinite(r.score)).length };
  }
  const unlike = (name) => Object.keys({ ...runs.clean.files, ...runs[name].files }).filter((f) => runs.clean.files[f] !== runs[name].files[f]);
  const report = { asOf: opt.asOf, listings, input: { listings: input.listings, withoutSnapshot: input.withoutSnapshot }, admitted: admitted.length, scored: runs.clean.scored, files: Object.keys(runs.clean.files).length,
    recordsUnlike: Object.fromEntries(NAMES.map((n) => [n, differs[n].length])), examples: Object.fromEntries(NAMES.filter((n) => differs[n].length).map((n) => [n, differs[n].slice(0, 5)])), boardFilesUnlike: { mixed: unlike('mixed'), 'no-snapshot': unlike('no-snapshot') }, valuesChanged: reached };
  fs.writeFileSync(path.join(opt.out, 'poison.json'), JSON.stringify(report, null, 1) + '\n');
  console.log(JSON.stringify(report, null, 1));
  // Without any snapshot the estimates are missing too, and one note beside a board row reads them; score, rank and track may not change.
  // Two empty runs are not the same: there have to be scores, and every variant has to have changed something.
  const real = runs.clean.scored > 0 && NAMES.every((n) => Object.values(reached[n]).some((x) => x > 0));
  return real && !NAMES.some((n) => differs[n].length) && !unlike('mixed').length && !unlike('no-snapshot').includes('rows.json') ? 0 : 1;
}

/** Whether a field keeps its value: a price, a target, an estimate, or a stamp of our own pull. @param {string} at Path. @returns {boolean} The verdict. */
const mayStay = (at) => ALLOWED.some((r) => r.test(at)) || STAMPS.some((r) => r.test(at));

module.exports = { ALLOWED, STAMPS, NAMES, poison, filesOf, main, mayStay };
if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error('[official-poison-run] ' + e.stack); process.exitCode = 1; });

'use strict';
/**
 * lib/sec-stated-accuracy.js: how exactly a filing states the amount of a day, where that is rougher than its other amounts (W17, method question 9).
 *
 * A later filing repeats the total assets of an older day in a table of tenths of a million: 1,534.6 for 1,534.559. Only the accuracy filed with the
 * amount shows that this is a rounding; zeros at its end show nothing. SEC's notes data sets carry it (scripts/sec-precision-fetch.js), from
 * 2023q3 on. An amount that is not in them counts in the unit of its sheet.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');

const PERIOD_FILE = /^\d{4}(-\d{2}|q[1-4])\.json\.gz$/;
// adsh, tag, version, ddate, qtrs, uom, dimh, coreg, durp, datp, value, dcml: an amount of one day, in dollars, of the whole registrant.
const AMOUNT = /\["(\d{10}-\d{2}-\d{6})","([^"]+)","[^"]*","(\d{8})","0","USD","0x0+","","[^"]*","[^"]*","(-?\d+(?:\.\d+)?)","(-\d)",/g;
/** A string of its own: one cut out of a larger text would keep all of it in memory. */
const own = (s) => Buffer.from(s).toString();

/** Reads one file piece by piece; whole they are too large. */
async function eachAmount(file, take) {
  const text = fs.createReadStream(file).pipe(zlib.createGunzip()).setEncoding('utf8');
  let rest = '';
  for await (const piece of text) {
    const all = rest + piece, end = all.lastIndexOf('],[') + 1;
    for (const m of all.slice(0, end).matchAll(AMOUNT)) take(m);
    rest = all.slice(end);
  }
  for (const m of rest.matchAll(AMOUNT)) take(m);
}

/**
 * The amounts of a day that a filing states more roughly than its finest one.
 * @param {string} dir Folder of scripts/sec-precision-fetch.js. @param {function(number): boolean} [wanted] Which firms, by CIK; default all.
 * @returns {Promise<Map<number, Object<string, Object<string, [number, number]>>>>} CIK -> filing -> 'Assets|202506|0' -> [amount, half the stated unit].
 */
async function statedAccuracy(dir, wanted = () => true) {
  const files = fs.readdirSync(dir).filter((n) => PERIOD_FILE.test(n)).sort(), out = new Map();
  if (!files.length) throw new Error('[sec-accuracy] no precision files in ' + dir);
  for (const n of files) {
    const file = path.join(dir, n), finest = new Map(), firmOf = new Map();
    await eachAmount(file, ([, accn, , , , d]) => { if (!(finest.get(accn) >= Number(d))) finest.set(own(accn), Number(d)); });
    if (!finest.size) throw new Error('[sec-accuracy] no amount could be read in ' + n);
    for (const [accn, cik] of await filers(file)) firmOf.set(accn, cik);
    await eachAmount(file, ([, accn, tag, day, val, d]) => {
      const cik = firmOf.get(accn);
      if (!(Number(d) < finest.get(accn)) || cik === undefined || !wanted(cik)) return;
      const firm = out.get(cik) || out.set(cik, {}).get(cik);
      (firm[own(accn)] ||= {})[own(tag + '|' + day.slice(0, 6)) + '|0'] = [Number(val), 0.5 * 10 ** -Number(d)];
    });
  }
  return out;
}

/** The filer of each filing: the list `sub` at the start of a file. */
async function filers(file) {
  const text = fs.createReadStream(file).pipe(zlib.createGunzip()).setEncoding('utf8');
  let head = '';
  for await (const piece of text) { head += piece; if (head.includes('"num":[[')) break; }
  return [...head.slice(head.indexOf('"sub":[[')).split('"num":[[')[0].matchAll(/\["(\d{10}-\d{2}-\d{6})","(\d+)"/g)].map((m) => [own(m[1]), Number(m[2])]);
}

/**
 * The printed statements of a firm with half the stated unit at the balance sheet amounts a filing states more roughly: row.rough = { '202506|0': 50000 }.
 * @param {Object<string, object[]>} prints Printed statements by filing. @param {Object<string, object>} [stated] The firm's part of statedAccuracy.
 * @returns {Object<string, object[]>} New statements for the filings that state something, the given ones for the others.
 */
function withAccuracy(prints, stated) {
  if (!stated) return prints;
  return Object.fromEntries(Object.entries(prints).map(([accn, statements]) => [accn, stated[accn] ? marked(statements, stated[accn]) : statements]));
}
function marked(statements, stated) {
  return statements.map((s) => (s.kind !== 'balance' ? s : { ...s, rows: s.rows.map((r) => {
    const tag = r.concept.replace(/^[^:]*:/, ''), rough = {};
    for (const [key, v] of Object.entries(r.values)) { const a = stated[tag + '|' + key]; if (a && a[0] === v) rough[key] = a[1]; }
    return Object.keys(rough).length ? { ...r, rough } : r;
  }) }));
}

module.exports = { statedAccuracy, withAccuracy };

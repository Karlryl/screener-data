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
const AMOUNT = /\["(\d{10}-\d{2}-\d{6})","([^"]+)","[^"]*","(\d{8})","0","USD","0x0+","","[^"]*","[^"]*","(-?\d+(?:\.\d+)?)","(-?\d)",/g;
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

/** The finest accuracy a filing states its amounts in. Nearly every filing states a few in whole dollars, so those count only from a tenth of all amounts on. */
function finestOf(counts) {
  const all = Object.values(counts).reduce((a, n) => a + n, 0), rough = Object.keys(counts).map(Number).filter((d) => d < 0);
  return Object.keys(counts).reduce((a, d) => a + (d >= 0 ? counts[d] : 0), 0) * 10 >= all ? 0 : Math.max(...rough);
}

/**
 * Collects the amounts of a day that a filing states more roughly than its finest ones. One period file is in memory at a time; what it gives
 * goes to a file, from which accuracyOf reads single firms.
 * @param {string} dir Folder of scripts/sec-precision-fetch.js. @param {string} kept File to write, new or replaced. @param {function(number): boolean} [wanted] Which firms, by CIK; default all.
 * @returns {Promise<{file: string, at: Map<number, number[][]>}>} The file and, by CIK, where the parts of the firm stand in it.
 */
async function statedAccuracy(dir, kept, wanted = () => true) {
  const files = fs.readdirSync(dir).filter((n) => PERIOD_FILE.test(n)).sort(), at = new Map();
  if (!files.length) throw new Error('[sec-accuracy] no precision files in ' + dir);
  fs.writeFileSync(kept, '');
  let end = 0;
  for (const n of files) {
    const file = path.join(dir, n), counts = new Map(), firms = new Map();
    await eachAmount(file, ([, accn, , , , d]) => { let c = counts.get(accn); if (!c) counts.set(own(accn), c = {}); c[Number(d)] = (c[Number(d)] || 0) + 1; });
    if (!counts.size) throw new Error('[sec-accuracy] no amount could be read in ' + n);
    const filing = new Map();
    for (const [accn, cik] of await filers(file)) {
      if (!counts.has(accn) || !wanted(cik)) continue;
      const amounts = {};
      (firms.get(cik) || firms.set(cik, {}).get(cik))[accn] = amounts;
      filing.set(accn, { amounts, finest: finestOf(counts.get(accn)) });
    }
    await eachAmount(file, ([, accn, tag, day, val, d]) => {
      const f = filing.get(accn);
      if (f && Number(d) < f.finest) f.amounts[own(tag + '|' + day.slice(0, 6)) + '|0'] = [Number(val), 0.5 * 10 ** -Number(d)];
    });
    for (const [cik, filings] of firms) {
      const text = Buffer.from(JSON.stringify(filings));
      fs.appendFileSync(kept, text);
      (at.get(cik) || at.set(cik, []).get(cik)).push([end, text.length]);
      end += text.length;
    }
  }
  return { file: kept, at };
}

/**
 * What the filings of one firm state.
 * @param {{file: string, at: Map<number, number[][]>}} [stated] Result of statedAccuracy. @param {number|string} cik
 * @returns {Object<string, Object<string, [number, number]>>|undefined} Filing -> 'Assets|202506|0' -> [amount, half the stated unit]; empty for a filing without a rougher amount, undefined for a firm that is not in the files.
 */
function accuracyOf(stated, cik) {
  const parts = stated?.at.get(Number(cik));
  if (!parts) return undefined;
  const fd = fs.openSync(stated.file, 'r');
  try {
    return Object.assign({}, ...parts.map(([from, size]) => { const b = Buffer.alloc(size); fs.readSync(fd, b, 0, size, from); return JSON.parse(b.toString()); }));
  } finally { fs.closeSync(fd); }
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
 * An empty row.rough says that the accuracy of the filing is known and the amount is stated as exactly as the others.
 * @param {Object<string, object[]>} prints Printed statements by filing. @param {Object<string, object>} [stated] Result of accuracyOf.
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
    return { ...r, rough };
  }) }));
}

module.exports = { statedAccuracy, accuracyOf, withAccuracy };

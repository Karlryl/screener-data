'use strict';
/**
 * lib/share-class-rights.js: a market value where a class has no price of its own, out of the rights printed in the filings. DRAFT, switched off:
 * only scripts/official-size-report.js --class-rights uses it; listedOnly and listedSharesOf below are always on. Whether a class may be valued this way is a question of method (docs/w17/s11-frage-klasse-ohne-kurs.md).
 *
 * value = price of the listed class x (its shares + the shares the other classes can be exchanged into). Every class on the cover needs a
 * proof in configs/share-class-rights.json; one class without a proof leaves the value empty, and the lower bound stays as it was.
 */
const ADDS_NOTHING = new Set(['no-claim', 'held-by-firm']); // only votes; or the whole class lies with the firm or its wholly owned subsidiaries, like own shares
const MAX_COUNT_AGE = 200, MAX_PRICE_AGE = 5, YEAR = 366, HALF_YEAR = 180; // days
const MAX_APART = 0.05; // of the other source's value; a choice, on the list of questions of method
const COUNTS = new Set(['count-fixed', 'count-published', 'no-claim', 'held-by-firm', 'sum-of-classes']);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const isAnnual = (form) => /^(10-K|10-KT|20-F|40-F)/.test(form || '');

/**
 * Whether the proofs of a firm still hold for the cover. They end with the next annual report: its year has ended when the count lies more than a year
 * behind the report that was read, and an annual report with another number is the next one.
 * A firm that has no annual report yet was read in a 10-Q. Its first annual report covers the quarter after that one at the earliest, so the next 10-Q
 * behind it has a count at least two quarters later: from half a year on such a proof has ended.
 * @param {object} record officialMarketValue result. @param {object} proof Entry of the firm; `form` is the form of the report that was read.
 * @returns {boolean} True when no annual report can have replaced the report that was read.
 */
function proofHolds(record, proof) {
  const gap = days(proof.period, record.asOf);
  return gap >= 0 && gap <= (isAnnual(proof.form) ? YEAR : HALF_YEAR) && (!isAnnual(record.form) || record.accn === proof.accn);
}

/**
 * The sum over the classes of a firm whose only gap is a class without a listing, before the comparison of valueByRights.
 * @param {object} record officialMarketValue result, after the checks of own and of new shares. @param {?object} proof Entry of configs/share-class-rights.json. @param {string} asOf Data day.
 * @returns {object} The record itself when it is not such a firm; else a copy with `value` and `byRight`, or with `rightsReason` saying why the value stays empty.
 */
function sumByRights(record, proof, asOf) {
  if (record.reason !== 'class-not-listed') return record;
  const no = (rightsReason) => ({ ...record, rightsReason });
  // applyNewShares leaves the reason of a record that was empty before; an old count is no base for a full value.
  if (record.newShares && record.newShares.result !== 'no-new-shares') return no(record.newShares.result === 'new-shares' ? 'new-shares-after-count' : 'new-shares-not-checked');
  if (!proof) return no('class-rights-not-read');
  if (!record.asOf || !proofHolds(record, proof)) return no('class-rights-of-an-older-report');
  // Units of the partnership below that no share on the cover stands for (Newmark, Simon Property): the sum over the classes is known to be too low.
  if (proof.unitsBeside) return no('units-outside-the-cover-page');
  const classes = record.classes || [], listed = classes.filter((c) => c.symbols?.length);
  if (!listed.length) return no('no-listed-class');
  if (new Set(classes.map((c) => c.class)).size !== classes.length) return no('one-class-twice');
  if (!(days(record.asOf, asOf) >= 0 && days(record.asOf, asOf) <= MAX_COUNT_AGE)) return no('count-too-old');
  for (const c of listed) {
    if (!(c.price > 0) || c.currency !== 'USD') return no('no-usd-price-of-the-listed-class');
    if (!c.priceDay || !(days(c.priceDay, asOf) >= 0 && days(c.priceDay, asOf) <= MAX_PRICE_AGE)) return no('price-too-old');
  }
  const counted = [];
  for (const c of classes) {
    if (c.symbols?.length) { counted.push({ class: c.class, count: c.value, per: 1, price: c.price, shares: c.value, right: 'listed' }); continue; }
    const right = proof.classes[c.class];
    if (!right || !COUNTS.has(right.result)) return no(right ? 'class-right-not-proven' : 'class-not-in-the-proof');
    if (ADDS_NOTHING.has(right.result)) { counted.push({ class: c.class, count: c.value, per: 0, price: 0, shares: 0, right: right.result }); continue; }
    // A cover can print the total beside its classes (Kiniksa). It is one only while it is exactly their sum; else it would be a class of its own.
    if (right.result === 'sum-of-classes') {
      if (c.value !== classes.reduce((sum, x) => (x === c ? sum : sum + x.value), 0)) return no('total-is-not-the-sum-of-the-classes');
      counted.push({ class: c.class, count: c.value, per: 0, price: 0, shares: 0, right: right.result }); continue;
    }
    // A rate that moves holds for the report that prints it.
    if (right.result === 'count-published' && right.rateAccn !== record.accn) return no('published-rate-of-another-report');
    const into = listed.find((l) => l.class === right.into);
    if (!into || !(right.per > 0)) return no('target-class-not-listed');
    counted.push({ class: c.class, count: c.value, per: right.per, price: into.price, shares: c.value * right.per, right: right.result, ...(right.claim === 'unit' && { unit: true }) });
  }
  const value = counted.reduce((sum, c) => sum + c.shares * c.price, 0);
  if (!(Number.isFinite(value) && value > 0)) return no('no-finite-value');
  return { ...record, value, reason: null, currency: 'USD', priceDay: listed.map((c) => c.priceDay).sort()[0], byRight: { accn: proof.accn, period: proof.period, classes: counted } };
}

/**
 * The market value of such a firm. The text of a report proves the claim of a class, not that the cover names every share; so the sum is compared with the
 * other source. That source is an alarm only: it can empty the value, it never enters it. More than 5 % apart needs a cause written down in the entry
 * (`apart`: the deviation it explains, and why); without one, or without a value to compare, there is no value.
 * @param {object} record See sumByRights. @param {?object} proof See sumByRights. @param {string} asOf Data day.
 * @param {?number|Array<?number>} other Market value of the other source in USD; of a firm with several listings one for each, and every one has to pass.
 * @returns {object} As sumByRights.
 */
function valueByRights(record, proof, asOf, other) {
  const summed = sumByRights(record, proof, asOf);
  if (summed === record || summed.rightsReason) return summed;
  const others = [other].flat().filter((v) => Number.isFinite(v) && v > 0), known = proof.apart?.deviation;
  if (!others.length) return { ...record, rightsReason: 'no-other-value-to-compare' };
  // The cause explains the deviation it was found for, not a later, larger one.
  const fits = (v) => { const apart = summed.value / v - 1; return Math.abs(apart) <= MAX_APART || (Number.isFinite(known) && Math.abs(apart - known) <= MAX_APART); };
  if (!others.every(fits)) return { ...record, rightsReason: 'apart-from-the-other-source-without-a-cause' };
  return summed;
}

/**
 * Says in the label of a full value that classes without a price count by their right of exchange. lib/official-size.js would call it a sum over the
 * prices of all classes; that file is sealed by protocol/gqs-00 and does not know such records. Beside an empty value it names why the rights gave none.
 * @param {object} evidence Result of sizeEvidence() of lib/official-size.js for the record. @param {object} record The record; without `byRight` and `rightsReason` the evidence comes back as it is.
 * @returns {object} The evidence, its `marketCap` with source, oldest price day of the listed classes and `byRight`, or with `rightsReason`.
 */
function labelByRights(evidence, record) {
  if (evidence.marketCap.value === null) return record?.rightsReason ? { ...evidence, marketCap: { ...evidence.marketCap, rightsReason: record.rightsReason } } : evidence;
  if (!record?.byRight) return evidence;
  const source = record.form ? 'SEC ' + record.form + ', share count x price of the listed class, other classes by their right of exchange' : null;
  return { ...evidence, marketCap: { ...evidence.marketCap, source, priceDay: record.priceDay || null, byRight: record.byRight } };
}

/**
 * Marks a firm known to have claims beside its listed classes, such as partnership units (Blackstone). Its market value is that of the listed common stock
 * like every other one, and the units are no part of it; what the whole equity is worth is a field of lib/official-ratios.js. Always
 * applied, with or without --class-rights, and not ended by a newer report: such claims go only when a filing says so and the entry is taken out.
 * @param {object} record Record of the firm after all other checks. @param {?object} proof Entry of configs/share-class-rights.json.
 * @returns {object} The record itself without `unitsBeside` in the entry; else a copy marked with it.
 */
function listedOnly(record, proof) {
  if (!proof?.unitsBeside) return record;
  return { ...record, unitsBeside: true };
}

/**
 * The value of the listed shares of such a firm where a class without a price leaves its market value empty, under a name of its own.
 * @param {object} evidence Result of sizeEvidence() for the record; its lower bound carries the proof of every class, count and price. @param {object} record Result of listedOnly.
 * @returns {object} The evidence, with `listedSharesValue` where the count is that of today: a count known to be too low proves the floor only.
 */
function listedSharesOf(evidence, record) {
  const classes = evidence.marketCapLowerBound?.classes;
  if (!record?.unitsBeside || !classes || record.oldCountIsLow || record.reason === 'new-shares-after-count' || ['new-shares', 'unclear'].includes(record.newShares?.result)) return evidence;
  const { priceDay, countDay } = evidence.marketCapLowerBound;
  return { ...evidence, listedSharesValue: { value: classes.reduce((sum, c) => sum + c.count * c.price, 0), currency: 'USD', label: 'Wert der notierten Aktien', shares: classes.length === 1 ? classes[0].count : null, priceDay, countDay } };
}

module.exports = { valueByRights, sumByRights, labelByRights, proofHolds, listedOnly, listedSharesOf };

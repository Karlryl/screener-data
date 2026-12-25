'use strict';
/**
 * lib/official-only.js: the switch "official company figures only" (W17). Off unless W17_OFFICIAL_ONLY=1, and off means that nothing changes.
 *
 * On, the run accepts records of the official loader (lib/official-snapshot.js) and nothing else: prepareSnapshot() of
 * lib/yahoo-q4-known-cases.js, the one door every reader of a snapshot goes through, throws on any other record. The side stores that
 * hold or repair vendor figures by ticker (hand tables, agency series accepted against the vendor, open vendor items) read as empty,
 * because a verdict on a vendor figure says nothing about an official one. Prices, price targets and estimates are not touched.
 */
/**
 * Whether this process may use official company figures only; read on every call, so a test can set it.
 * @returns {boolean} True only with W17_OFFICIAL_ONLY=1.
 */
const officialOnly = () => process.env.W17_OFFICIAL_ONLY === '1';

/**
 * A side store of vendor figures, or its empty form while the switch is on.
 * @param {*} store Loaded and validated store.
 * @param {*} empty The same shape without a row.
 * @returns {*} One of the two.
 */
const vendorStore = (store, empty) => (officialOnly() ? empty : store);

/**
 * Refuses a record the official loader did not build.
 * @param {?object} snapshot Any snapshot.
 * @returns {void}
 */
function requireOfficial(snapshot) {
  // Required here: official-record.js needs the market value guard, which asks this file.
  if (!require('./official-record.js').isOfficialRecord(snapshot)) throw new Error(`official-only: ${snapshot?.meta?.ticker || '?'} was not built by the official loader; this run shows official company figures only`);
}

// Our reason texts name the vendor as the source of the statements; said about an official figure that is wrong. The day of a quote needs no source.
const WORDS = [['laut Yahoo ', ''], ['in den Anbieterdaten', 'in den ausgelesenen Berichten'], ['beim Anbieter', 'in den ausgelesenen Berichten'], [' des Anbieters', ''],
  ['der Anbieter dafür nur Jahreswerte liefert', 'die ausgelesenen Berichte dafür nur Jahreswerte enthalten'],
  ['Der Anbieter führt die Zahlen', 'Die ausgelesenen Berichte zeigen die Zahlen'], [', und die übrigen Quartale passen nicht zusammen (viertes Quartal 2025 mit negativem Umsatz)', ''],
  ['Null des Datenlieferanten', 'Null in den ausgelesenen Berichten'], ['kopierte Zahl des Datenlieferanten', 'doppelt übernommene Zahl'],
  ['Kursmeldung von Yahoo', 'Kursmeldung'], ['sobald Yahoo eine aktuelle Kursmeldung liefert', 'sobald eine aktuelle Kursmeldung vorliegt']];

/**
 * A German reason text with the source it really has: unchanged while the switch is off.
 * @param {string} text Text that may name the vendor.
 * @returns {string} The text without the vendor while the switch is on.
 */
const sourceText = (text) => (officialOnly() ? WORDS.reduce((t, [from, to]) => t.replaceAll(from, to), text) : text);

/**
 * The marks by which findash tells an official list from one of today: on the file and on every scored row. The file also names the day
 * the official figures were built for (W17_OFFICIAL_AS_OF, set by the step that exchanges the folder).
 * @returns {{figuresSource?: string, figuresAsOf?: string}} Empty while the switch is off.
 */
function fileMark() {
  if (!officialOnly()) return {};
  const day = process.env.W17_OFFICIAL_AS_OF;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) throw new Error('official-only: W17_OFFICIAL_AS_OF names no day');
  return { figuresSource: 'official', figuresAsOf: day };
}

/**
 * The mark of one scored row.
 * @returns {{scoreSource?: string}} Empty while the switch is off.
 */
const rowMark = () => (officialOnly() ? { scoreSource: 'official' } : {});

const NAME_FIELDS = ['ticker', 'name', 'country', 'region', 'sector', 'industry', 'exchange', 'exchangeName', 'fullExchangeName', 'quoteType', 'tradingCurrency', 'tradingCurrencyOriginal', 'stalePriceHold'];
const NO_OFFICIAL = 'Für diese Firma gibt es bei uns noch keine geprüften amtlichen Zahlen.';

/**
 * What a list may still say about a listing without official figures: who it is and where its price stands. A list of what is taken,
 * so a new field of the vendor stays out.
 * @param {object} stored Stored snapshot of the vendor; it is not changed.
 * @returns {object} A snapshot without any company figure.
 */
function namesOnly(stored) {
  const high = stored.metrics?.fiftyTwoWeekHigh, time = stored.marketCap?.regularMarketTime;
  return { meta: Object.fromEntries(NAME_FIELDS.filter((k) => stored.meta?.[k] !== undefined).map((k) => [k, stored.meta[k]])), price: { ...stored.price }, marketCap: { value: null, ...(time === undefined ? {} : { regularMarketTime: time }) },
    metrics: high ? { fiftyTwoWeekHigh: high } : {}, timeseries: {}, annual: {} };
}

module.exports = { NO_OFFICIAL, NAME_FIELDS, namesOnly, officialOnly, vendorStore, requireOfficial, sourceText, fileMark, rowMark };

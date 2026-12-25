'use strict';
/**
 * lib/official-fx.js — official exchange rates (ECB reference rates, Federal Reserve H.10)
 * and the one conversion rule for official amounts (W17 plan 4.3). Pure: no network, no files.
 *
 * SHADOW: nothing that computes a board number may read the store (tests/official-fx.test.js).
 *
 * Rule: every amount carries its own currency and is converted to US dollars exactly once.
 * The record it goes into is never asked: a snapshot with meta.fxConverted:true says nothing
 * about an amount that is added later in another currency.
 */

const zip = require('./zip-stream.js');

const MAX_AGE_DAYS = 10;
const DAY_MS = 86400000;
const ORDER = ['ecb', 'h10'];                       // fixed in advance, never chosen by value
const UNIT_SCALES = [1, 1e3, 1e6, 1e9];
// Same names as pull-yahoo.js (_fxFactorFor). Case matters: 'GBp' is pence, 'GBP' is pounds.
const SUBUNITS = { GBp: 'GBP', GBX: 'GBP', ILA: 'ILS', ZAc: 'ZAR' };

// Fixed list of the daily H.10 series. A series not listed here stops the parser: its
// direction must be confirmed by a person, not guessed. null = known, deliberately not stored.
const H10_SERIES = {
  'RXI$US_N.B.AL': ['AUD', 'usdPerUnit'],
  'RXI$US_N.B.EU': ['EUR', 'usdPerUnit'],
  'RXI$US_N.B.NZ': ['NZD', 'usdPerUnit'],
  'RXI$US_N.B.UK': ['GBP', 'usdPerUnit'],
  'RXI_N.B.SF': ['ZAR', 'perUsd'],
  'RXI_N.B.BZ': ['BRL', 'perUsd'],
  'RXI_N.B.CA': ['CAD', 'perUsd'],
  'RXI_N.B.CH': ['CNY', 'perUsd'],
  'RXI_N.B.DN': ['DKK', 'perUsd'],
  'RXI_N.B.HK': ['HKD', 'perUsd'],
  'RXI_N.B.IN': ['INR', 'perUsd'],
  'RXI_N.B.JA': ['JPY', 'perUsd'],
  'RXI_N.B.MA': ['MYR', 'perUsd'],
  'RXI_N.B.MX': ['MXN', 'perUsd'],
  'RXI_N.B.NO': ['NOK', 'perUsd'],
  'RXI_N.B.SI': ['SGD', 'perUsd'],
  'RXI_N.B.KO': ['KRW', 'perUsd'],
  'RXI_N.B.SL': ['LKR', 'perUsd'],
  'RXI_N.B.SD': ['SEK', 'perUsd'],
  'RXI_N.B.SZ': ['CHF', 'perUsd'],
  'RXI_N.B.TA': ['TWD', 'perUsd'],
  'RXI_N.B.TH': ['THB', 'perUsd'],
  // The bolivar was redenominated several times under changing codes; 'VEB' names no single unit.
  'RXI_N.B.VES': null,
};

const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
  && Number.isFinite(Date.parse(d)) && new Date(Date.parse(d)).toISOString().slice(0, 10) === d;
const isRate = (r) => typeof r === 'number' && Number.isFinite(r) && r > 0;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);

function parseRate(text, where) {
  const r = /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
  if (!isRate(r)) throw new Error(`official-fx: not a positive number at ${where}: ${JSON.stringify(text)}`);
  return r;
}

/**
 * Parse an ECB reference rate XML (daily, 90-day or historic). Rates are foreign currency per euro.
 * @param {string} xml - Complete XML document as published.
 * @returns {{dates: Object<string, Object<string, number>>}} Raw ECB rates per date and currency.
 * @throws {Error} Truncated or unexpected document, bad date or rate, duplicate entry.
 */
function parseEcbXml(xml) {
  if (!/<gesmes:subject>Reference rates<\/gesmes:subject>/.test(xml) || !/<\/gesmes:Envelope>\s*$/.test(xml)) {
    throw new Error('official-fx: ECB document is not a complete reference rate file');
  }
  const dates = {};
  let taken = 0;
  for (const block of xml.matchAll(/<Cube time=(["'])([^"']*)\1\s*>([\s\S]*?)<\/Cube>/g)) {
    const day = block[2];
    if (!isDay(day) || dates[day]) throw new Error('official-fx: ECB bad or repeated date ' + JSON.stringify(day));
    dates[day] = {};
    for (const c of block[3].matchAll(/<Cube currency=(["'])([A-Z]{3})\1 rate=(["'])([^"']*)\3\s*\/>/g)) {
      if (dates[day][c[2]] !== undefined) throw new Error(`official-fx: ECB ${c[2]} twice on ${day}`);
      dates[day][c[2]] = parseRate(c[4], `ECB ${day} ${c[2]}`);
      taken++;
    }
  }
  // Every rate in the file must have been read; a changed layout must not drop some silently.
  const present = (xml.match(/\bcurrency=/g) || []).length;
  if (!taken || taken !== present) throw new Error(`official-fx: ECB layout changed, read ${taken} of ${present} rates`);
  return { dates };
}

/**
 * Parse the H.10 release data file (SDMX XML). Only daily currency series are read; index series
 * are skipped. The direction comes from the source's own description and must agree with H10_SERIES.
 * @param {string} xml - H10_data.xml from the release page's XML package.
 * @param {{since?: string}} [opts] - Skip observations before this date (the file starts in 1971).
 * @returns {{quote: Object<string, string>, dates: Object<string, Object<string, number>>}}
 *   Quote direction per currency ('usdPerUnit' or 'perUsd') and raw values per date.
 * @throws {Error} Truncated document, unknown series, direction mismatch, bad value.
 */
function parseH10Xml(xml, opts = {}) {
  if (!/<\/message:MessageGroup>\s*$/.test(xml)) throw new Error('official-fx: H.10 document is truncated');
  const quote = {};
  const dates = {};
  for (const s of xml.matchAll(/<kf:Series ([^>]*)>([\s\S]*?)<\/kf:Series>/g)) {
    const attr = {};
    for (const a of s[1].matchAll(/([A-Z_]+)="([^"]*)"/g)) attr[a[1]] = a[2];
    if (attr.FREQ !== '9' || /^Index:/.test(attr.UNIT || '')) continue;
    const name = attr.SERIES_NAME;
    if (!Object.prototype.hasOwnProperty.call(H10_SERIES, name)) {
      throw new Error('official-fx: H.10 unknown series ' + JSON.stringify(name));
    }
    if (H10_SERIES[name] === null) continue;
    const [currency, direction] = H10_SERIES[name];
    const described = /\(USD per [A-Z]{3}\)/.exec(s[2]);
    const fromSource = described ? 'usdPerUnit' : 'perUsd';
    if (attr.CURRENCY !== currency || attr.UNIT !== 'Currency' || attr.UNIT_MULT !== '1'
      || fromSource !== direction || (described && described[0] !== `(USD per ${currency})`)) {
      throw new Error(`official-fx: H.10 series ${name} no longer matches the fixed list (${currency}, ${direction})`);
    }
    quote[currency] = direction;
    const observations = s[2].match(/<frb:Obs /g) || [];
    let seen = 0;
    for (const o of s[2].matchAll(/<frb:Obs OBS_STATUS="([^"]*)" OBS_VALUE="([^"]*)" TIME_PERIOD="([^"]*)"\s*\/>/g)) {
      seen++;
      const [, status, value, day] = o;
      if (opts.since && day < opts.since) continue;
      if (!isDay(day)) throw new Error('official-fx: H.10 bad date ' + JSON.stringify(day));
      if (status === 'ND') continue;                 // no data (US holiday)
      if (status !== 'A') throw new Error(`official-fx: H.10 unknown status ${status} in ${name} ${day}`);
      (dates[day] || (dates[day] = {}))[currency] = parseRate(value, `H.10 ${day} ${currency}`);
    }
    if (seen !== observations.length) throw new Error('official-fx: H.10 observation layout changed in ' + name);
  }
  if (!Object.keys(dates).length) throw new Error('official-fx: H.10 document holds no rates');
  return { quote, dates };
}

/**
 * Read H10_data.xml out of the release page's ZIP package.
 * @param {Buffer} buf - Complete ZIP file.
 * @returns {string} XML text.
 * @throws {Error} Not a ZIP, or the data member is missing or incomplete.
 */
function h10XmlFromZip(buf) {
  const pointer = zip.leseVerzeichnisZeiger(buf.subarray(Math.max(0, buf.length - zip.EOCD_MAX_SUCHE)), buf.length);
  const entries = zip.leseVerzeichnis(buf.subarray(pointer.cdOffset, pointer.cdOffset + pointer.cdGroesse), pointer.anzahl);
  const entry = entries.find((e) => e.name === 'H10_data.xml');
  if (!entry) throw new Error('official-fx: H10_data.xml is not in the package');
  const xml = zip.entpackeEintrag(buf.subarray(entry.lfhOffset), entry);
  if (xml.length !== entry.uncompressedSize) throw new Error('official-fx: H10_data.xml unpacked short');
  return xml.toString('utf8');
}

/**
 * The value in force for a stored source, date and currency: the newest revision, else the first value.
 * @param {Object} table - Store object (external-data/official-fx.json).
 * @param {string} source - 'ecb' or 'h10'.
 * @param {string} date - Rate date.
 * @param {string} currency - ISO code.
 * @returns {number|undefined} Raw value as the source quotes it.
 */
function storedValue(table, source, date, currency) {
  const revisions = table.revisions || [];
  for (let i = revisions.length - 1; i >= 0; i--) {
    const r = revisions[i];
    if (r.source === source && r.date === date && r.currency === currency) return r.rate;
  }
  const row = table.rates[source] && table.rates[source][date];
  return row ? row[currency] : undefined;
}

function sourceRate(table, source, currency, day) {
  const rows = table.rates[source] || {};
  for (const date of Object.keys(rows).filter((d) => d <= day).sort().reverse()) {
    let usdPerUnit;
    if (source === 'ecb') {
      const usd = storedValue(table, source, date, 'USD');          // USD per euro
      const own = currency === 'EUR' ? 1 : storedValue(table, source, date, currency);
      if (!isRate(usd) || !isRate(own)) continue;
      usdPerUnit = usd / own;
    } else {
      const value = storedValue(table, source, date, currency);
      if (!isRate(value)) continue;
      const direction = table.h10Quote && table.h10Quote[currency];
      if (direction !== 'usdPerUnit' && direction !== 'perUsd') return null;
      usdPerUnit = direction === 'usdPerUnit' ? value : 1 / value;
    }
    return { source, rateDate: date, usdPerUnit };
  }
  return null;
}

/**
 * US dollars for one unit of a currency on a day. ECB first, H.10 second. Uses the newest rate on
 * or before the day, never a later one; older than 10 calendar days gives no number.
 * Note: H.10 is published weekly, so a past day may use a rate that was not yet public on that day.
 * @param {string} currency - ISO code, or a subunit (GBp, GBX, GBPENCE, ILA, ZAc). Case matters.
 * @param {string} day - Day the number is for, YYYY-MM-DD.
 * @param {Object} table - Store object with rates.ecb, rates.h10, h10Quote and revisions.
 * @returns {{ok: true, currency: string, usdPerUnit: number, source: string, rateDate: (string|null),
 *   ageDays: number} | {ok: false, currency: *, reason: string, rateDate?: string, ageDays?: number}}
 */
function usdPerUnit(currency, day, table) {
  const no = (reason, extra) => ({ ok: false, currency, reason, ...extra });
  if (!isDay(day)) return no('bad-day');
  if (!table || !table.rates) return no('no-table');
  if (typeof currency !== 'string') return no('unknown-currency');
  const pence = /^gbpence$/i.test(currency);
  const major = pence ? 'GBP' : (Object.prototype.hasOwnProperty.call(SUBUNITS, currency) ? SUBUNITS[currency] : currency);
  if (!/^[A-Z]{3}$/.test(major)) return no('unknown-currency');
  const divisor = major === currency ? 1 : 100;
  if (major === 'USD') return { ok: true, currency, usdPerUnit: 1 / divisor, source: 'identity', rateDate: null, ageDays: 0 };
  let newestTooOld = null;
  for (const source of ORDER) {
    const hit = sourceRate(table, source, major, day);
    if (!hit) continue;
    const ageDays = daysBetween(hit.rateDate, day);
    if (ageDays <= MAX_AGE_DAYS) {
      return { ok: true, currency, usdPerUnit: hit.usdPerUnit / divisor, source, rateDate: hit.rateDate, ageDays };
    }
    if (!newestTooOld || hit.rateDate > newestTooOld.rateDate) newestTooOld = { rateDate: hit.rateDate, ageDays };
  }
  if (newestTooOld) return no('rate-too-old', newestTooOld);
  const listed = ORDER.some((s) => Object.values(table.rates[s] || {}).some((row) => row[major] !== undefined))
    || (major === 'EUR' && Object.keys(table.rates.ecb || {}).length > 0);
  return no(listed ? 'no-rate' : 'unknown-currency');
}

/**
 * Convert one official amount to US dollars, exactly once.
 * @param {number} value - Amount in `currency`, in units of `unitScale`.
 * @param {string} currency - The amount's OWN currency (never the record's).
 * @param {number} unitScale - 1, 1e3 (thousands), 1e6 (millions) or 1e9.
 * @param {string} day - Data day, YYYY-MM-DD.
 * @param {Object} table - Store object, see usdPerUnit.
 * @param {Object|null|false} [already] - The amount's own conversion mark (an earlier result of this
 *   function), or nothing. A record's meta.fxConverted flag is refused.
 * @returns {Object} {ok:true, converted:true, value, currency:'USD', originalValue, originalCurrency,
 *   unitScale, rate (USD per one original unit), rateDate, source, ageDays} or {ok:false, reason}.
 * @throws {TypeError} `already` is not an amount mark (for example `true` or a snapshot's meta).
 */
function convertOfficialAmount(value, currency, unitScale, day, table, already) {
  if (already) {
    if (already.converted !== true || 'fxConverted' in already) {
      throw new TypeError('official-fx: `already` must be the mark of this amount, not a record flag');
    }
    const same = already.currency === 'USD' && currency === 'USD' && unitScale === 1 && value === already.value;
    return same ? already : { ok: false, reason: 'mark-does-not-match-amount' };
  }
  if (!Number.isFinite(value)) return { ok: false, reason: 'value-not-finite' };
  if (!UNIT_SCALES.includes(unitScale)) return { ok: false, reason: 'unknown-unit-scale' };
  const rate = usdPerUnit(currency, day, table);
  if (!rate.ok) return rate;
  const usd = value * unitScale * rate.usdPerUnit;
  if (!Number.isFinite(usd)) return { ok: false, reason: 'value-not-finite' };
  return {
    ok: true, converted: true, value: usd, currency: 'USD',
    originalValue: value, originalCurrency: currency, unitScale,
    rate: rate.usdPerUnit, rateDate: rate.rateDate, source: rate.source, ageDays: rate.ageDays,
  };
}

/**
 * Check one freshly parsed source on its own and against what is already stored.
 * @param {string} source - 'ecb' or 'h10'.
 * @param {{dates: Object, quote?: Object}} parsed - Parser result.
 * @param {Object|null} table - Current store, or null on the first run.
 * @param {string} today - YYYY-MM-DD; no rate may be later.
 * @returns {string[]} Problems; empty means the source may be stored.
 */
function checkSource(source, parsed, table, today) {
  const min = { ecb: { currencies: 25, dates: 55 }, h10: { currencies: 18, dates: 55 } }[source];
  const problems = [];
  const days = Object.keys(parsed.dates).sort();
  if (days.length < min.dates) problems.push(`only ${days.length} dates, expected ${min.dates}`);
  if (!days.length) return problems;
  const newest = days[days.length - 1];
  if (newest > today) problems.push(`date in the future: ${newest}`);
  if (daysBetween(newest, today) > 14) problems.push(`newest date ${newest} is more than 14 days old`);
  // ECB publishes a full row every day; in H.10 single series may be 'ND', so only the newest row counts.
  for (const day of source === 'ecb' ? days : [newest]) {
    const n = Object.keys(parsed.dates[day]).length;
    if (n < min.currencies) problems.push(`${day}: only ${n} currencies, expected ${min.currencies}`);
    if (source === 'ecb' && !parsed.dates[day].USD) problems.push(`${day}: no USD rate`);
  }
  const stored = (table && table.rates[source]) || {};
  for (const [day, row] of Object.entries(stored)) {
    if (day > newest) { problems.push(`stored date ${day} is newer than the newest fetched ${newest}`); continue; }
    if (day < days[0]) continue;                     // rolled out of the source's window
    const lost = Object.keys(row).filter((c) => !parsed.dates[day] || parsed.dates[day][c] === undefined);
    if (lost.length) problems.push(`${day}: stored rates missing from the source: ${lost.join(',')}`);
  }
  for (const [currency, direction] of Object.entries((source === 'h10' && table && table.h10Quote) || {})) {
    if (parsed.quote[currency] && parsed.quote[currency] !== direction) problems.push(`${currency}: quote direction changed`);
  }
  return problems;
}

/**
 * Add the fetched rates to the store. Append only: a first value is never changed; a different
 * later value is appended to `revisions`.
 * @param {Object|null} table - Current store, or null.
 * @param {{ecb: {dates: Object}, h10: {dates: Object, quote: Object}}} fetched - Checked parser results.
 * @param {string} seenAt - ISO timestamp of the fetch.
 * @returns {{table: Object, added: number, revised: number}} New store object (input untouched).
 */
function mergeStore(table, fetched, seenAt) {
  const next = table ? JSON.parse(JSON.stringify(table)) : {
    schema: 'official-fx/v1',
    note: 'SHADOW. ecb = foreign currency per euro; h10 = as quoted, see h10Quote. Append only.',
    sources: {
      ecb: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml',
      h10: 'https://www.federalreserve.gov/releases/h10/data/FRB_h10_xml.zip',
    },
    fetchedAt: null, h10Quote: {}, rates: { ecb: {}, h10: {} }, revisions: [],
  };
  let added = 0;
  let revised = 0;
  for (const source of ORDER) {
    for (const date of Object.keys(fetched[source].dates).sort()) {
      for (const [currency, rate] of Object.entries(fetched[source].dates[date])) {
        const previous = storedValue(next, source, date, currency);
        if (previous === undefined) {
          (next.rates[source][date] || (next.rates[source][date] = {}))[currency] = rate;
          added++;
        } else if (previous !== rate) {
          next.revisions.push({ source, date, currency, rate, previous, seenAt });
          revised++;
        }
      }
    }
  }
  Object.assign(next.h10Quote, fetched.h10.quote);
  if (added || revised) next.fetchedAt = seenAt;
  return { table: next, added, revised };
}

module.exports = {
  parseEcbXml, parseH10Xml, h10XmlFromZip, usdPerUnit, convertOfficialAmount,
  checkSource, mergeStore, storedValue, H10_SERIES, SUBUNITS, MAX_AGE_DAYS,
};

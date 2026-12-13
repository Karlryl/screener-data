'use strict';
/** NSE quarterly revenue: pure selection, parsing and append-only storage helpers. */
const crypto = require('node:crypto');
const A = require('../scripts/build-inannual');
const S = require('./exchange-quarter-store');
const FINANCIALS = 'Integrated Filing- Financials';
// NSE moved to .in (measured 04.12.2026: www.nseindia.com answers 301/403, lists now link
// nsearchives.nseindia.in). The old archive host still serves the files stored before the move.
const BASIS = 'https://www.nseindia.in';
const ARCHIVE = 'nsearchives.nseindia.in';
const ARCHIVES = new Set([ARCHIVE, 'nsearchives.nseindia.com']);
// Bump when parseQuarter derives new fields, so the fetcher re-reads known filings once.
const PARSER = 4; // 4: year-to-date revenue (ytdRevenue, ytdStart) for restatementSignal
const END = /^\d{4}-(03-31|06-30|09-30|12-31)$/;
const SYMBOL = /^[A-Z0-9][A-Z0-9&.-]{0,39}$/;

/** Validate a calendar date, without Date.parse's invalid-day rollover.
 * @param {string} value ISO calendar date */
function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

/** Parse an exchange timestamp in India Standard Time, not the machine timezone.
 * @param {string} value NSE timestamp */
function timestamp(value) {
  const m = /^(\d{1,2}-[A-Za-z]{3}-\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(value || '');
  const day = m && A.nseDatum(m[1]);
  if (!validDate(day) || +m[2] > 23 || +m[3] > 59 || +m[4] > 59) return null;
  return { day, ms: Date.parse(`${day}T${m[2]}:${m[3]}:${m[4]}+05:30`) };
}

/** Restrict filing downloads to the exchange archive, with no redirect or credentials.
 * @param {string} url filing URL */
function archiveUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('Ungueltige XBRL-Adresse'); }
  if (u.protocol !== 'https:' || !ARCHIVES.has(u.hostname) || u.port || u.username || u.password
      || u.search || u.hash || !/^\/corporate\/xbrl\/[A-Za-z0-9_.-]+\.xml$/.test(u.pathname)) {
    throw new Error('XBRL-Adresse liegt nicht im erlaubten NSE-Archiv');
  }
  return u.href;
}

/** Select the latest revision of each quarter's own consolidated financial filing.
 * @param {object|Array} payload exact integrated-filing-results response
 * @param {string} symbol NSE symbol
 * @param {string} asOf last allowed observation date */
function selectFilings(payload, symbol, asOf) {
  if (!SYMBOL.test(symbol) || !validDate(asOf)) throw new Error('Symbol oder Stichtag ungueltig');
  const rows = Array.isArray(payload) ? payload : payload?.data;
  if (!Array.isArray(rows)) throw new Error('NSE-Antwort ohne data-Liste');
  if (!Array.isArray(payload) && (!Number.isInteger(payload.totalCount)
      || payload.totalCount > rows.length)) throw new Error('NSE-Liste unvollstaendig oder abgeschnitten');
  const selected = new Map();
  for (const row of rows) {
    if (row.type !== FINANCIALS || row.consolidated !== 'Consolidated') continue;
    if (row.symbol !== symbol) throw new Error('Fremdes Symbol in NSE-Liste');
    const end = A.nseDatum(row.qe_Date);
    if (!validDate(end) || !END.test(end)) throw new Error('Ungueltiger Quartalsstichtag');
    if (end > asOf) continue;
    if (!['Original', 'Revised', 'Revision'].includes(row.type_Sub)) throw new Error('Unbekannte Meldungsfassung');
    if (!/^\d+$/.test(String(row.seq_Id))) throw new Error('Meldungskennung fehlt');
    const times = ['broadcast_Date', 'creation_Date', 'revised_Date'].map(k => {
      if (row[k] == null || row[k] === '') return null;
      const t = timestamp(row[k]);
      if (!t) throw new Error('Unlesbare Meldungszeit: ' + k);
      return t;
    }).filter(Boolean);
    if (!times.length) throw new Error('Meldungszeit fehlt');
    const latest = times.reduce((a, b) => a.ms >= b.ms ? a : b);
    const broadcast = timestamp(row.broadcast_Date);
    if (latest.day > asOf) continue;
    if (latest.day < end || (broadcast && broadcast.day < end)) throw new Error('Meldung vor Quartalsende');
    const filing = {
      symbol, periodEnd: end, url: archiveUrl(row.xbrl), filingId: String(row.seq_Id),
      consolidated: row.consolidated, revision: row.type_Sub,
      broadcastDate: row.broadcast_Date || null, creationDate: row.creation_Date || null,
      revisedDate: row.revised_Date || null,
      filed: (broadcast || latest).day,
      filedDateSource: broadcast ? 'broadcast_Date' : 'latest-creation-or-revision',
      // A revision cannot inherit the original's earlier eligibility date.
      availableAfter: latest.day, orderingTime: latest.ms,
      companyName: row.cmName || row.smName || null,
    };
    const prev = selected.get(end);
    if (prev && prev.orderingTime === filing.orderingTime && prev.filingId === filing.filingId
        && JSON.stringify(prev) !== JSON.stringify(filing)) throw new Error('Widerspruechliche Meldungsdubletten');
    if (!prev || filing.orderingTime > prev.orderingTime
        || (filing.orderingTime === prev.orderingTime && BigInt(filing.filingId) > BigInt(prev.filingId))) {
      selected.set(end, filing);
    }
  }
  return [...selected.values()].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
}

/** Why a list yields no consolidated quarter: 'standalone-only' when the firm files only
 * standalone financials up to asOf, otherwise 'no-filings'. Standalone figures are never used.
 * @param {object|Array} payload exact integrated-filing-results response
 * @param {string} asOf last allowed observation date */
function emptyReason(payload, asOf) {
  const rows = (Array.isArray(payload) ? payload : payload?.data) || [];
  const due = rows.filter(r => r.type === FINANCIALS && (A.nseDatum(r.qe_Date) || '9999') <= asOf);
  return due.some(r => r.consolidated === 'Standalone') && !due.some(r => r.consolidated === 'Consolidated')
    ? 'standalone-only' : 'no-filings';
}

/** RevenueFromOperations of one non-dimensional consolidated period ending at `end`, or null when the
 * file has no such context. `start` fixes the period start; null accepts one year-to-date start (6, 9 or
 * 12 months, a month's first day) before `before`. The dates reported as facts and the context's own
 * dates must both prove the period; units must be plain INR and all amounts identical.
 * @param {string} xml original XBRL document
 * @param {object} p parseXbrl result of xml
 * @param {string} tk NSE symbol
 * @param {string} end period end
 * @param {string|null} start period start, or null for the year-to-date context
 * @param {string} [before] year-to-date start must lie before this day (the quarter start) */
function periodRevenue(xml, p, tk, end, start, before) {
  const contexts = [];
  for (const id of (p.fakten.get('RevenueFromOperations') || new Map()).keys()) {
    const k = p.kontexte.get(id);
    if (!k || k.dims || k.instant) continue;
    const factStart = A.fakt(p, 'DateOfStartOfReportingPeriod', id, tk);
    const factEnd = A.fakt(p, 'DateOfEndOfReportingPeriod', id, tk);
    if (factEnd !== end) continue;
    if (start ? factStart !== start : !(typeof factStart === 'string' && factStart < before
        && [6, 9, 12].includes(S.monthsSpan(factStart, end)))) continue;
    if (k.start !== factStart || k.ende !== end) throw new Error('Kontext und gemeldete Periode widersprechen sich');
    if (A.fakt(p, 'NatureOfReportStandaloneConsolidated', id, tk) !== 'Consolidated') {
      throw new Error('Datei-Riegel: kein Konzernabschluss');
    }
    contexts.push(id);
  }
  if (!contexts.length) return null;
  const starts = new Set(contexts.map(id => p.kontexte.get(id).start));
  if (starts.size !== 1) throw new Error('Mehrdeutiger Jahreszeitraum');
  const amounts = [];
  for (const id of contexts) {
    const raw = A.fakt(p, 'RevenueFromOperations', id, tk), value = A.zahl(raw);
    if (value == null || value < 0) throw new Error('Umsatz fehlt oder ist ungueltig');
    const facts = [...xml.matchAll(/<([\w-]+):RevenueFromOperations\s([^>]*?)>([\s\S]*?)<\/\1:RevenueFromOperations>/g)]
      .filter(m => (/\bcontextRef="([^"]+)"/.exec(m[2]) || [])[1] === id);
    if (!facts.length) throw new Error('Umsatzeinheit fehlt');
    for (const m of facts) {
      const attr = m[2], unit = (/\bunitRef="([^"]+)"/.exec(attr) || [])[1];
      if (/\bnil="(?:true|1)"/.test(attr) || /\bscale=/.test(attr)) throw new Error('Nil oder Inline-Skalierung im Roh-XBRL');
      const units = [...xml.matchAll(/<xbrli:unit id="([^"]+)"[^>]*>([\s\S]*?)<\/xbrli:unit>/g)].filter(x => x[1] === unit);
      if (units.length !== 1 || !/^\s*<xbrli:measure>iso4217:INR<\/xbrli:measure>\s*$/.test(units[0][2])) {
        throw new Error('Umsatzeinheit ist nicht eindeutig INR');
      }
      amounts.push({ value, raw, unit, decimals: (/\bdecimals="([^"]+)"/.exec(attr) || [])[1] || null });
    }
  }
  if (amounts.some(x => x.value !== amounts[0].value)) throw new Error('Widerspruechliche Quartalsumsaetze');
  return { contexts, amounts, start: [...starts][0] };
}

/** Extract revenue from operations from the current three-month context only.
 * @param {string} xml original XBRL document
 * @param {object} filing validated integrated filing entry */
function parseQuarter(xml, filing) {
  if (filing.consolidated !== 'Consolidated') throw new Error('Listen-Riegel: kein Konzernabschluss');
  if (!END.test(filing.periodEnd) || !validDate(filing.periodEnd)) throw new Error('Quartalsende ungueltig');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('XBRL mit externer Entitaet abgelehnt');
  const ids = [...xml.matchAll(/<xbrli:context id="([^"]+)"/g)].map(m => m[1]);
  if (new Set(ids).size !== ids.length) throw new Error('Doppelte Kontextkennung');
  const p = A.parseXbrl(xml), tk = filing.symbol;
  if (!['in-capmkt', 'in-bse-fin'].includes(p.taxonomie)) throw new Error('Unbekannte XBRL-Taxonomie');
  // The raw XML escapes "&" (ARE&M is written ARE&amp;M); decode the five XML entities first.
  const fileSymbol = String(A.faktDokument(p, 'Symbol', tk) || '')
    .replace(/&(lt|gt|quot|apos|amp);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e]);
  if (fileSymbol !== tk) throw new Error('Datei gehoert zu anderem Symbol');
  if (A.faktDokument(p, 'DescriptionOfPresentationCurrency', tk) !== 'INR') throw new Error('Waehrung ist nicht INR');
  const rounding = A.faktDokument(p, 'LevelOfRounding', tk)
    || A.faktDokument(p, 'LevelOfRoundingUsedInFinancialStatements', tk);
  if (!A.RUNDUNGSSTUFEN.has(rounding)) throw new Error('Unbekannte Rundungsstufe');
  const start = filing.periodEnd.slice(0, 5) + String(Number(filing.periodEnd.slice(5, 7)) - 2).padStart(2, '0') + '-01';
  const quarter = periodRevenue(xml, p, tk, filing.periodEnd, start);
  if (!quarter) throw new Error('Kein aktueller Dreimonatsumsatz aus RevenueFromOperations');
  const { contexts, amounts } = quarter;
  // Year-to-date revenue of the same filing (6M/9M/12M up to the quarter end), read under the same
  // context, consolidation, unit and conflict rules. Kept beside the quarter for restatementSignal;
  // any doubt leaves it empty with the reason, and never fails the quarter itself.
  let ytd = null, ytdIssue = null;
  try { ytd = periodRevenue(xml, p, tk, filing.periodEnd, null, start); } catch (e) { ytdIssue = e.message; }
  const revenue = amounts[0].value;
  // Self-check against the filing's own total: revenue + other income = total income.
  // Recorded per quarter: "skipped" when the file lacks one of the two totals.
  const total = A.zahl(A.fakt(p, 'Income', contexts[0], tk)), other = A.zahl(A.fakt(p, 'OtherIncome', contexts[0], tk));
  const selfCheck = total != null && other != null ? 'passed' : 'skipped';
  if (selfCheck === 'passed' && Math.abs(revenue + other - total) > Math.abs(total) * 0.001) {
    throw new Error('Umsatz plus sonstige Ertraege ergibt nicht den Gesamtertrag der Datei');
  }
  // Excise duty: Ind AS revenue includes it (liquor, refining); the filing discloses it as an
  // other-expenses line of the same quarter. Vendors report revenue net of it (ABDL, CHENNPETRO
  // match to the rupee). Kept beside the as-filed revenue, never instead of it. Any excise line
  // that is not plainly "excise duty (on sales)" leaves the net value empty (no guess).
  let excise = null, unclear = false;
  for (const [id, d] of p.fakten.get('DescriptionOfOtherExpenses') || []) {
    const k = p.kontexte.get(id);
    if (!k || k.start !== start || k.ende !== filing.periodEnd || !/excise/i.test(String(d))) continue;
    const v = A.zahl(A.fakt(p, 'OtherExpenses', id, tk));
    if (typeof d !== 'string' || !/^\s*excise duty( on sales?)?\s*$/i.test(d) || v == null || v < 0) unclear = true;
    else excise = (excise || 0) + v;
  }
  if (unclear || excise >= revenue) excise = null;
  return {
    parser: PARSER, selfCheck, exciseDuty: excise, revenueNetOfExcise: excise == null ? null : revenue - excise,
    periodStart: start, periodEnd: filing.periodEnd, duration: '3M', consolidated: true,
    revenue, revenueAsFiled: amounts[0].raw, currency: 'INR',
    ytdRevenue: ytd ? ytd.amounts[0].value : null, ytdStart: ytd ? ytd.start : null, ytdIssue,
    unit: amounts[0].unit, multiplier: 1, rounding, decimals: amounts[0].decimals,
    element: 'RevenueFromOperations', taxonomy: p.taxonomie, contexts: contexts.sort(),
    filed: filing.filed, filedDateSource: filing.filedDateSource, broadcastDate: filing.broadcastDate,
    creationDate: filing.creationDate, revisedDate: filing.revisedDate,
    availableAfter: filing.availableAfter, availabilityRule: 'next-NSE-trading-day-after-availableAfter',
    filingId: filing.filingId, revision: filing.revision, url: filing.url,
    contentSha256: crypto.createHash('sha256').update(xml).digest('hex'),
  };
}

// Year-to-date minus the quarter may differ from the stored earlier quarters by rounding only.
const RESTATEMENT_TOLERANCE = 0.001;
// XBRL template family from the archive file name; financial templates define revenue differently.
const FINANCIAL_TEMPLATE = /^INTEGRATED_FILING_(NBFC|BANK|INSURANCE)_/;

/** Restatement signal of one firm: in its newest stored filing with a year-to-date reading, YTD minus
 * the quarter must equal the earlier quarters of the same fiscal year as stored (filed then), within
 * 0.1 %. A gap means the firm restated an earlier quarter, so its older vendor comparatives may be
 * restated too. Not checkable (no YTD reading, an earlier quarter not stored) gives gap null, flag false.
 * @param {object} company store company {quarterly: {periodEnd: [observation, ...]}}; last observation counts
 * @returns {{flag: boolean, gap: number|null, period: string|null}} */
function restatementSignal(company) {
  const q = company?.quarterly || {};
  // The quarter key is the period end (parseQuarter stores the same value as periodEnd).
  const end = Object.keys(q).sort().reverse()
    .find(e => Number.isFinite(q[e]?.at(-1)?.ytdRevenue) && typeof q[e].at(-1).ytdStart === 'string');
  if (!end) return { flag: false, gap: null, period: null };
  const o = q[end].at(-1), months = S.monthsSpan(o.ytdStart, end), none = { flag: false, gap: null, period: end };
  if (![6, 9, 12].includes(months)) return none;
  let earlier = 0;
  for (let i = 1, e = S.quarterBefore(end); i < months / 3; i++, e = S.quarterBefore(e)) {
    const v = q[e]?.at(-1)?.revenue;
    if (!Number.isFinite(v)) return none;
    earlier += v;
  }
  if (!(earlier > 0)) return none;
  const gap = (o.ytdRevenue - o.revenue - earlier) / earlier;
  return { flag: Math.abs(gap) > RESTATEMENT_TOLERANCE + 1e-12, gap, period: end };
}

/** True when any stored quarter of the firm comes from a financial XBRL template (NBFC, bank, insurer).
 * @param {object} company store company {quarterly: {periodEnd: [observation, ...]}} */
function financialTemplate(company) {
  return Object.values(company?.quarterly || {}).some(list => (list || []).some(o =>
    FINANCIAL_TEMPLATE.test(String(o?.url || '').split('/').pop())));
}

/** Build conservative listing aliases from unique, identical full watchlist names.
 * No suffix replacement or shortened-name matching is used.
 * @param {Array} stocks watchlist records */
function listingMap(stocks) {
  const names = new Map(), aliases = {}, evidence = {}, unresolved = [];
  const indian = stocks.filter(s => /\.(NS|BO)$/.test(s.ticker));
  const name = s => String(s.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  for (const s of indian) {
    if (!name(s)) continue;
    if (!names.has(name(s))) names.set(name(s), []);
    names.get(name(s)).push(s);
  }
  for (const s of indian.filter(x => x.ticker.endsWith('.NS'))) {
    if (!SYMBOL.test(s.ticker.slice(0, -3))) throw new Error('Ungueltiger NSE-Ticker');
    aliases[s.ticker] = s.ticker;
  }
  for (const s of indian.filter(x => x.ticker.endsWith('.BO'))) {
    const group = names.get(name(s)) || [], ns = group.filter(x => x.ticker.endsWith('.NS'));
    if (ns.length === 1 && group.filter(x => x.ticker.endsWith('.BO')).length === 1) {
      aliases[s.ticker] = ns[0].ticker;
      evidence[s.ticker] = { canonical: ns[0].ticker, basis: 'unique-exact-full-watchlist-name', name: s.name };
    } else unresolved.push(s.ticker);
  }
  return { aliases, evidence, unresolved };
}

/** Create an empty shadow-only store.
 * @param {object} mapping listingMap result */
function emptyStore(mapping = { aliases: {}, evidence: {} }) {
  return { version: 1, market: 'IN', mode: 'shadow', aliases: { ...mapping.aliases },
    aliasEvidence: { ...mapping.evidence }, sources: {}, companies: {} };
}

/** Append a validated quarter, preserving all observations and confirmations.
 * @param {object} store mutable store
 * @param {string} ticker canonical .NS ticker
 * @param {object} observation parseQuarter result
 * @param {object} confirmation source id and observed time */
function appendQuarter(store, ticker, observation, confirmation) {
  if (!ticker.endsWith('.NS') || store.aliases[ticker] !== ticker) throw new Error('Kanonischer NSE-Ticker fehlt');
  const company = store.companies[ticker] ||= { quarterly: {} };
  return S.mergeObservation(company.quarterly[observation.periodEnd] ||= [], observation, confirmation);
}

/** Extend aliases without reassigning previously recorded identities.
 * @param {object} store mutable store
 * @param {object} mapping listingMap result */
function extendAliases(store, mapping) {
  for (const [alias, canonical] of Object.entries(mapping.aliases)) {
    if (store.aliases[alias] && store.aliases[alias] !== canonical) throw new Error('Alias-Zuordnung hat sich geaendert: ' + alias);
    store.aliases[alias] = canonical;
    if (mapping.evidence[alias] && !store.aliasEvidence[alias]) store.aliasEvidence[alias] = mapping.evidence[alias];
  }
}

/** Check the shared append-only contract plus the India listing metadata.
 * @param {object|null} before old store
 * @param {object} after proposed store */
function assertStore(before, after) {
  if (after.version !== 1 || after.market !== 'IN' || after.mode !== 'shadow'
      || !after.aliases || !after.aliasEvidence || !after.sources || !after.companies) throw new Error('Ungueltiger NSE-Speicher');
  S.assertAppendOnly(before, after);
  for (const field of ['aliases', 'aliasEvidence']) for (const [k, v] of Object.entries(before?.[field] || {})) {
    if (JSON.stringify(after[field][k]) !== JSON.stringify(v)) throw new Error('NSE-Speicher aendert ' + field + ': ' + k);
  }
}

module.exports = { FINANCIALS, BASIS, ARCHIVE, ARCHIVES, PARSER, validDate, timestamp, archiveUrl, selectFilings, emptyReason,
  parseQuarter, restatementSignal, financialTemplate, RESTATEMENT_TOLERANCE, listingMap, emptyStore, appendQuarter, extendAliases, assertStore };

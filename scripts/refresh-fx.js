#!/usr/bin/env node
/**
 * Tag 124b: Daily FX-Refresh
 * Holt aktuelle FX-Raten via Yahoo Currency-Endpoint und schreibt fx-rates.json.
 */
'use strict';
const fs = require('fs');
const path = require('path');
// Tag 189: F-DP-033 — atomic write factored into shared helper.
const { writeFileAtomic } = require('../lib/atomic-write.js');

let YahooFinance = null;
try { YahooFinance = require('yahoo-finance2').default; }
catch (e) { try { YahooFinance = require('/tmp/node_modules/yahoo-finance2').default; } catch (e2) {} }
// Tag 211c: silence yahoo-finance2 schema-validation logging (see
// refresh-universe.js for full rationale).
const yf = YahooFinance ? new YahooFinance({
  suppressNotices: ['yahooSurvey'],
  validation: { logErrors: false, logOptionsErrors: false }
}) : null;

// F-DP-009: Expanded currency list — added PLN, TRY, THB, IDR, MYR, PHP, VND, CZK,
// HUF, RON, AED, SAR, QAR, ILS, ZAR (already present) and other international currencies.
const CURRENCIES = [
  // Major / already-present
  'EUR', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'JPY', 'HKD', 'CNY',
  'AUD', 'CAD', 'KRW', 'INR', 'TWD', 'BRL', 'MXN', 'ZAR', 'SGD',
  // F-DP-009: additional international currencies missing from original list
  'PLN',  // Polish Zloty
  'TRY',  // Turkish Lira
  'THB',  // Thai Baht
  'IDR',  // Indonesian Rupiah
  'MYR',  // Malaysian Ringgit
  'PHP',  // Philippine Peso
  'VND',  // Vietnamese Dong
  'CZK',  // Czech Koruna
  'HUF',  // Hungarian Forint
  'RON',  // Romanian Leu
  'AED',  // UAE Dirham
  'SAR',  // Saudi Riyal
  'QAR',  // Qatari Riyal
  'ILS',  // Israeli Shekel
  // Bau-Plan 2026-07-03 (Karl "alles bauen"): Waehrungen fuer die neu gebauten Laender-Adapter
  // (Neuseeland, Chile, Kolumbien, Argentinien). Ohne diese droppt mcap-prefilter die Namen fail-closed.
  // Nur die Waehrungen SCOREBARER Maerkte — PEN/EGP/MAD/PKR etc. weggelassen (deren Maerkte sind Yahoo-Dead-Zones).
  'NZD',  // Neuseeland-Dollar
  'CLP',  // Chilenischer Peso
  'COP',  // Kolumbianischer Peso
  'ARS',  // Argentinischer Peso
  // 04.12.2026: PEN after all. The .LM market stays a dead zone, but NYSE-listed Peruvian
  // issuers report in PEN (BAP, IFS, CPAC); without the rate pull-yahoo drops them as
  // fx-unknown and the 30-day prune removed IFS and CPAC from the watchlist (run 47257070233).
  'PEN',  // Peruanischer Sol
  // Same error class, same run: every other currency it logged as fx-unknown. Each Yahoo pair
  // checked on 04.12.2026 (fresh quote, inverse pair consistent, plausible level).
  'KZT',  // Kasachischer Tenge (Kaspi.kz, KSPI)
  'GEL',  // Georgischer Lari (Lion Finance / Bank of Georgia, BGEO.L); Yahoo keeps no history
          // for this pair, the quote matched the National Bank of Georgia within 0.4 %
  'ISK',  // Islaendische Krone (Arion banki, Islandsbanki, Solid Clouds)
  'MAD',  // Marokkanischer Dirham (Maroc Telecom, IAM.PA)
  'PGK',  // Papua-Neuguinea-Kina (BSP Financial Group, BFL.AX)
];

// 04.12.2026 (Codex review of #160, P1): Yahoo can keep serving an old quote for a pair it no longer
// updates (GEL has no history there). Counting that as a success would stamp lastSuccessAt with today and
// let pull-yahoo's per-currency FX_STALE_DAYS gate pass an old rate, so an undated quote or one older
// than this is a failed fetch (the old lastSuccessAt stays, the staleness clock keeps running).
const MAX_QUOTE_AGE_DAYS = 7;

/**
 * Accept a quote only with a price and a quote time no older than MAX_QUOTE_AGE_DAYS.
 * @param {object|null} q yahoo-finance2 quote result.
 * @param {number} [nowMs] Clock for tests.
 * @returns {number|null} The rate, or null for a missing, undated or stale quote.
 */
function rateFromQuote(q, nowMs = Date.now()) {
  if (!q || !q.regularMarketPrice) return null;
  const t = q.regularMarketTime instanceof Date ? q.regularMarketTime.getTime()
    : typeof q.regularMarketTime === 'number' ? q.regularMarketTime * (q.regularMarketTime < 1e12 ? 1000 : 1) : NaN;
  if (!Number.isFinite(t) || (nowMs - t) / 86400000 > MAX_QUOTE_AGE_DAYS) return null;
  return q.regularMarketPrice;
}

async function fetchFXRate(currency) {
  if (!yf) throw new Error('yahoo-finance2 not available');
  const symbol = currency + 'USD=X';
  try {
    const q = await yf.quote(symbol);
    const rate = rateFromQuote(q);
    if (rate === null && q && q.regularMarketPrice) {
      console.error('FX quote for ' + currency + ' is undated or older than ' + MAX_QUOTE_AGE_DAYS + ' days ('
        + String(q.regularMarketTime) + '), counted as failed');
    }
    return rate;
  } catch (e) {
    console.error('FX fetch failed for ' + currency + ': ' + e.message);
    return null;
  }
}

// F-DP-010: Per-currency success tracking so stale rates are detectable.
// We store perCurrencyMeta[currency] = { lastSuccessAt, lastAttemptAt }
// fetchedAt on the top-level record only updates on a SUCCESSFUL batch (at least one success).
// Each currency independently tracks lastSuccessAt.
const STALE_WARN_DAYS = 7;

/**
 * R5-SK-002: Darf fx-rates.json ueberhaupt geschrieben werden?
 *
 * Nein, wenn in diesem Lauf KEIN Kurs gelang UND es keinen frueheren Stempel gibt:
 * dann landete bisher `fetchedAt: null` auf der Platte, und das Frische-Gate im
 * Tageslauf las null als "nicht messbar" -> Alter 0 -> gruen. Der schlimmste Tag sah
 * damit am frischesten aus. Gar nicht zu schreiben ist ehrlicher: dann greift der
 * "Datei fehlt"-Zweig des Gates (Warnung, harte Fallback-Kurse in pull-yahoo).
 *
 * Ein Fehl-Lauf MIT frueherem Stempel schreibt weiter — dort ist der eingefrorene
 * Stempel genau das Alterssignal, das die 7-/30-Tage-Schwellen messen (F-DP-010).
 */
const darfSchreiben = (anySuccess, existingFetchedAt) => Boolean(anySuccess) || existingFetchedAt != null;

const isValidRefreshRate = (rate) => Number.isFinite(rate) && rate > 0;

/** Split carried-forward rates without logging or mutating the source object. */
function partitionExistingRates(existing) {
  const valid = {};
  const invalid = [];
  for (const [currency, rate] of Object.entries(existing)) {
    if (isValidRefreshRate(rate)) valid[currency] = rate;
    else invalid.push([currency, rate]);
  }
  return { valid, invalid };
}

/** Preserve valid carry-forwards while keeping the USD identity rate authoritative. */
function mergeExistingRates(validExisting) {
  return Object.assign({ USD: 1.0 }, validExisting, { USD: 1.0 });
}

async function main() {
  const outPath = path.join(__dirname, '..', 'fx-rates.json');
  let existing = { USD: 1.0 };
  let existingMeta = {};  // F-DP-010: per-currency metadata from previous run
  let existingFetchedAt = null;
  if (fs.existsSync(outPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      existing = prev.rates || existing;
      existingMeta = prev.currencyMeta || {};
      existingFetchedAt = prev.fetchedAt || null;
    } catch (e) {
      // Tag 229c-3: previously `catch (e) {}` silently swallowed JSON parse
      // errors. On a corrupt fx-rates.json (truncated write, mid-IO crash on
      // the prior run, manual edit gone wrong), the script would proceed
      // with empty existingMeta — wiping every currency's lastSuccessAt and
      // resetting the per-currency staleness clock. The next pull-yahoo run
      // would then trust live rates that look fresh (because pull-yahoo
      // reads currencyMeta from the file we just wrote) when actually
      // EVERY rate that failed today has been silently downgraded to "no
      // historical success at all". Per-currency stale-detection
      // (pull-yahoo loadFx F-DP-051) goes blind.
      //
      // Fix: emit GitHub-Actions error annotation + back up the corrupt file
      // for forensics. We still proceed (fresh rates are better than no
      // rates) but the operator sees a loud signal in CI logs and can
      // restore the backup or refresh from git history.
      const backup = outPath + '.corrupt.' + Date.now();
      try { fs.copyFileSync(outPath, backup); } catch (_) {}
      console.error('::error::fx-rates.json is corrupt (' + e.message +
        '). Backup at ' + backup + '. Per-currency staleness history is being rebuilt from this run only.');
    }
  }
  // V-SK-001 (Hard Review 2026-07-31): `existing` came straight off disk. A rate
  // that predates this validation (or a hand-edited fx-rates.json) could carry a
  // 0/negative/non-numeric value forward FOREVER on every subsequent fetch
  // failure, since a failed fetch just keeps whatever was already in `rates`.
  // Drop invalid old values here so a fetch failure degrades to "no rate for
  // this currency" (pull-yahoo falls back to its hardcoded table) instead of
  // silently perpetuating a corrupt one.
  const { valid: validExisting, invalid: invalidExisting } = partitionExistingRates(existing);
  for (const [c, r] of invalidExisting) {
    console.error('::error::fx-rates.json had invalid existing rate for ' + c + ' (' + r + ') — dropping, not carrying forward');
  }
  const rates = mergeExistingRates(validExisting);
  const currencyMeta = Object.assign({}, existingMeta);
  const failed = [];
  const nowIso = new Date().toISOString();

  for (const c of CURRENCIES) {
    const rate = await fetchFXRate(c);
    // F-DP-010: update lastAttemptAt unconditionally; update lastSuccessAt only on success
    if (!currencyMeta[c]) currencyMeta[c] = {};
    currencyMeta[c].lastAttemptAt = nowIso;

    if (isValidRefreshRate(rate)) {
      rates[c] = rate;
      currencyMeta[c].lastSuccessAt = nowIso;
      console.log('  ' + c + 'USD = ' + rate.toFixed(5));
    } else {
      // F-DP-010: keep old rate but do NOT update fetchedAt — stale rate remains detectable
      failed.push(c);
      const lastSuccess = currencyMeta[c].lastSuccessAt || null;
      if (lastSuccess) {
        const staleDays = (Date.now() - new Date(lastSuccess).getTime()) / 86400000;
        if (staleDays > STALE_WARN_DAYS) {
          console.warn('FX STALE:', c, 'last success:', lastSuccess,
            '(' + Math.round(staleDays) + ' days ago)');
        }
      }
    }
    await new Promise(r => setTimeout(r, 200));
  }

  // F-DP-010: only update top-level fetchedAt when at least one currency succeeded this run
  const anySuccess = CURRENCIES.some(c => currencyMeta[c] && currencyMeta[c].lastSuccessAt === nowIso);
  const out = {
    fetchedAt: anySuccess ? nowIso : existingFetchedAt,
    rates,
    failed,
    currencyMeta  // F-DP-010: per-currency success tracking
  };
  // R5-SK-002: lieber gar keine Datei als eine mit fetchedAt:null (Begruendung an
  // darfSchreiben oben). Exit 1 haette dieser Lauf ohnehin gleich genommen — die
  // Gates unten greifen bei null Erfolgen immer —, nur eben NACH dem Schreiben.
  if (!darfSchreiben(anySuccess, existingFetchedAt)) {
    console.error('::error::Kein einziger FX-Kurs abrufbar UND kein frueherer fetchedAt-Stempel vorhanden — '
      + 'fx-rates.json wird NICHT geschrieben. Ein fetchedAt:null wuerde das Frische-Gate als "frisch" lesen.');
    process.exit(1);
  }
  // F-SM-016 (Tag 179) → factored into shared lib/atomic-write.js in Tag 189
  // (F-DP-033). Previous inline tmp+rename was correct but duplicated; helper
  // also cleans up the tmp file on failure.
  writeFileAtomic(outPath, JSON.stringify(out, null, 2));
  console.log('Wrote fx-rates.json with ' + Object.keys(rates).length + ' currencies, ' + failed.length + ' failed');
  // Tag 218 (audit F-217a-06): also fail on critical-currency blackout. The
  // previous 50% gate (16-of-32 failures still passes) missed the scenario
  // where every emerging-market currency fails simultaneously (Yahoo
  // geo-blocking, Cloudflare edge issues with EM ticker symbols). The
  // 6-currency critical set covers the most material non-USD exposures in
  // our universe — losing 3+ of these means non-USD pricing is unreliable.
  if (failed.length > 0) console.warn('FX FAILED:', failed.join(','));
  const CRITICAL = new Set(['BRL','MXN','INR','TWD','KRW','HKD']);
  const criticalFailed = failed.filter(c => CRITICAL.has(c));
  if (criticalFailed.length >= 3) {
    console.error('::error::Critical FX blackout: ' + criticalFailed.length + ' of 6 critical currencies failed (' + criticalFailed.join(',') + ')');
    process.exit(1);
  }
  if (failed.length > CURRENCIES.length / 2) process.exit(1);
}

if (require.main === module) {
  main().catch(e => { console.error(e); process.exit(1); });
}
module.exports = {
  fetchFXRate,
  rateFromQuote,
  MAX_QUOTE_AGE_DAYS,
  darfSchreiben,
  isValidRefreshRate,
  partitionExistingRates,
  mergeExistingRates,
};

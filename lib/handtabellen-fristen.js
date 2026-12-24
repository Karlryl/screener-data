'use strict';
/**
 * Deadline report for share-count and sourced annual-year hand tables: which rows run out of
 * `reviewBy` within a window, and what that does to the boards. Report only: nothing here reads or writes a
 * snapshot, and no board number depends on it.
 *
 * Effect of a row after its reviewBy (lib/market-cap-guard.js, lib/ads-hand-table.js), from the data day after it:
 *   table row with withholdUnverified true -> the corrected value is no longer applied, the marketCap stays empty
 *                                             (the firm leaves the board unless another listing of it still has a value)
 *   table row without it                   -> still applied, the pull only warns (reviewOverdue)
 *   _holds row                             -> was already empty, stays empty (the pull only warns)
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MS_DAY = 864e5;
const BOARDS = { 'consumer-discretionary': 'Zyklischer Konsum', 'consumer-staples': 'Basiskonsum', energy: 'Energie', financials: 'Finanzen', 'health-care': 'Gesundheit', industrials: 'Industrie', 'it-services': 'IT-Dienste', materials: 'Rohstoffe', 'real-estate': 'Immobilien', semiconductors: 'Halbleiter', 'software-comm-services': 'Software und Kommunikation', 'tech-hardware': 'Technische Hardware', utilities: 'Versorger' };

const NEVER_TAKES_OVER = new Set(['non-us', 'data-suspect']);
const dayNo = d => Date.parse(d + 'T00:00:00Z') / MS_DAY;
const isDay = d => typeof d === 'string' && DAY.test(d) && Number.isFinite(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d; // 2026-11-31 is no date
const plusDay = d => new Date((dayNo(d) + 1) * MS_DAY).toISOString().slice(0, 10);
const de = d => d.split('-').reverse().join('.');
const nameKey = s => String(s).trim().toLowerCase();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * Lists every case of the hand table: its table rows and its hold rows, with the effect kind and the reviewBy as written.
 * @param {object} tabelle Parsed share-count hand table.
 * @returns {{ticker: string, art: string, reviewBy: string}[]} Every case.
 */
function faelle(tabelle) {
  const holds = tabelle && typeof tabelle._holds === 'object' && tabelle._holds ? tabelle._holds : {};
  const rows = Object.entries(tabelle || {}).filter(([k, v]) => !k.startsWith('_') && v && typeof v === 'object')
    .map(([ticker, r]) => ({ ticker, art: r.withholdUnverified === true ? 'faellt' : 'wirkt-weiter', reviewBy: r.reviewBy }));
  return [...rows, ...Object.entries(holds).map(([ticker, r]) => ({ ticker, art: 'bleibt-leer', reviewBy: r && r.reviewBy }))];
}

/**
 * Reports the table rows whose reviewBy ends within the window, by firm and board loss, as German lines (report only).
 * @param {{tabelle: object, universum: object[], datum: string, tage?: number, sourcedAnnualTable?: object}} opts tabelle: the parsed share-count table;
 *   universum: rows of filter/universum.json (t ticker, n name, b board, rk rank, mc market cap); datum: the data day;
 *   sourcedAnnualTable: optional annual-year fixture, otherwise the registered production table;
 *   reviewHolds: optional fixture of the ratios held until a person has checked them, otherwise the production table.
 * @returns {{zeilen: string[], faellt: object[], leerVorFrist: object[], ungueltig: string[]}}
 */
function fristen({ tabelle, universum, datum, tage = 30, sourcedAnnualTable = require('../configs/sourced-annual-years.json'),
  reviewHolds = require('../configs/financial-known-cases.json').reviewHolds || [] }) {
  if (!isDay(datum)) throw new Error('datum must be a calendar date YYYY-MM-DD');
  const byTicker = new Map(universum.map(r => [r.t, r]));
  const byName = new Map();
  for (const r of universum) if (r.n) byName.set(nameKey(r.n), [...(byName.get(nameKey(r.n)) || []), r]);
  const all = faelle(tabelle);
  const ungueltig = all.filter(f => !isDay(f.reviewBy)).map(f => f.ticker);
  const gueltig = all.filter(f => isDay(f.reviewBy)).map(f => ({ ...f, tageBis: dayNo(f.reviewBy) - dayNo(datum) }));
  const inFenster = gueltig.filter(f => f.tageBis <= tage);
  const faellt = inFenster.filter(f => f.art === 'faellt');
  const ablaufend = new Set(faellt.map(f => f.ticker));
  const hatWert = r => Number.isFinite(r.mc) && r.mc > 0;
  const zeilen = [];

  const firmen = new Map(); // firm name (or the ticker when the export does not know it) -> fall cases
  for (const f of faellt) {
    const name = byTicker.get(f.ticker)?.n || f.ticker;
    firmen.set(name, [...(firmen.get(name) || []), f]);
  }
  const beschreibe = (name, faelleDerFirma) => {
    const gruppe = byName.get(nameKey(name)) || [];
    const auf = gruppe.filter(r => r.b && Number.isFinite(r.rk));
    // The scoring keeps one listing per firm. A second listing that has a value, is no hold, is not expiring and is held back
    // from the boards as the duplicate (aus has 'dup-issuer'; other markers such as mischwaehrung do not matter to the scoring)
    // can take over; a listing with a code from NEVER_TAKES_OVER (OTC lines, suspect data) never can. Whether it really takes over is decided by the scoring, not measured here.
    const ersatz = gruppe.find(r => !ablaufend.has(r.t) && hatWert(r) && !(tabelle._holds && tabelle._holds[r.t]) && !r.b && Array.isArray(r.aus) && r.aus.includes('dup-issuer') && !r.aus.some(c => NEVER_TAKES_OVER.has(c)));
    const tickers = faelleDerFirma.map(f => f.ticker).join(', ');
    if (!gruppe.length) return `${tickers} (nicht im Export, Boardfolge nicht feststellbar)`;
    if (!auf.length) return `${name} (${tickers}; steht auf keinem Board)`;
    const stand = auf.map(r => `${BOARDS[r.b] || r.b} Rang ${r.rk}`).join(' und ');
    const frist = ersatz && tabelle[ersatz.t]?.reviewBy ? ` (deren Frist: ${de(tabelle[ersatz.t].reviewBy)})` : '';
    return `${name} (${tickers}; ${stand}; fällt vom Board${ersatz ? `, es sei denn, die Zweitnotiz ${ersatz.t} übernimmt, das ist nicht geprüft${frist}` : ''})`;
  };

  const daten = [...new Set(faellt.map(f => f.reviewBy))].sort();
  for (const d of daten) {
    const heute = faellt.filter(f => f.reviewBy === d);
    const tageBis = heute[0].tageBis;
    const wann = tageBis < 0 ? `seit ${plural(-tageBis, 'Tag', 'Tagen')} überschritten` : tageBis === 0 ? 'heute' : `in ${plural(tageBis, 'Tag', 'Tagen')}`;
    const namen = [...new Set(heute.map(f => byTicker.get(f.ticker)?.n || f.ticker))].sort();
    const teile = namen.map(n => beschreibe(n, heute.filter(f => (byTicker.get(f.ticker)?.n || f.ticker) === n)));
    zeilen.push(`Frist ${de(d)} (${wann}): Die Aktienzahl-Zeilen von ${plural(namen.length, 'Firma', 'Firmen')} laufen aus, ihr Börsenwert bleibt ab dem Datentag ${de(plusDay(d))} leer, ohne dass Karl dazu eine weitere Meldung bekommt. Betroffen: ${teile.join('; ')}.`);
  }

  const leer = inFenster.filter(f => f.art === 'bleibt-leer');
  const weiter = inFenster.filter(f => f.art === 'wirkt-weiter');
  if (leer.length || weiter.length) {
    const zusatz = [];
    if (leer.length) zusatz.push(`${plural(leer.length, 'Zeile', 'Zeilen')} mit ohnehin leerem Börsenwert (${leer.map(f => f.ticker).join(', ')}), nur ein Hinweis im Protokoll des Datenabrufs`);
    if (weiter.length) zusatz.push(`${weiter.length === 1 ? '1 Zeile, die nach der Frist weiter gilt' : `${weiter.length} Zeilen, die nach der Frist weiter gelten`} (${weiter.map(f => f.ticker).join(', ')}), nur ein Hinweis im Protokoll des Datenabrufs`);
    zeilen.push(`Weitere Fristen in ${tage} Tagen ohne Folge für die Boards: ${zusatz.join('; ')}.`);
  }
  if (ungueltig.length) zeilen.push(`Warnung: Die Frist (reviewBy) fehlt oder ist kein Datum bei ${ungueltig.join(', ')}; ihr Ablauf wird nicht gemeldet.`);

  // The Galaxy case: Yahoo changes the share count, the row no longer matches, the value empties although the deadline is not reached.
  const leerVorFrist = gueltig.filter(f => f.art === 'faellt' && f.tageBis >= 0 && byTicker.has(f.ticker) && !hatWert(byTicker.get(f.ticker)))
    .map(f => ({ ticker: f.ticker, name: byTicker.get(f.ticker)?.n || null, reviewBy: f.reviewBy }));
  if (leerVorFrist.length) {
    zeilen.push(`Hinweis: Bei ${leerVorFrist.map(f => `${f.name || f.ticker} (${f.ticker})`).join(', ')} ist der Börsenwert leer, obwohl die Handtabelle die Aktienzahl noch bis zur Frist belegt; mögliche Ursachen sind eine vom Anbieter geänderte Aktienzahl oder ein anderer Ausschlussgrund der Zeile. Die Zeile prüfen.`);
  }
  // Annual rows are reviewed monthly: warn in the last week, not from day one.
  const annualWarningDays = Math.min(tage, 7);
  for (const r of sourcedAnnualTable.records) {
    if (!isDay(r.reviewBy)) {
      zeilen.push(`Warnung: Die Frist (reviewBy) des ergänzten Jahresstands fehlt oder ist ungültig bei ${r.ticker}.`);
      continue;
    }
    const tageBis = dayNo(r.reviewBy) - dayNo(datum);
    if (tageBis > annualWarningDays) continue;
    const wann = tageBis < 0 ? `seit ${plural(-tageBis, 'Tag', 'Tagen')} überschritten` : tageBis === 0 ? 'heute' : `in ${plural(tageBis, 'Tag', 'Tagen')}`;
    zeilen.push(`Frist ${de(r.reviewBy)} (${wann}): Der ergänzte Jahresstand von ${r.issuer} (${[r.ticker, ...r.listingAliases].join(', ')}) entfällt ab dem Datentag ${de(plusDay(r.reviewBy))}. Ohne aktuelle Anbieterwerte können Bruttogewinnwachstum und jährliche Beschleunigung leer werden; Score und Rang können sich ändern. Erledigt, sobald der Anbieter Umsatz und Bruttogewinn bis ${de(r.end)} mit passender Währung, Einheit und Vergleichsbasis liefert und dies geprüft ist; andernfalls die Quellen und Vorjahreswerte vor Ablauf erneut prüfen.`);
  }
  // Ratios held until review (Bosch, 000990.SZ, 23.12.2026) stay empty after the date, so only this line brings somebody back to them.
  for (const h of reviewHolds) {
    const tageBis = dayNo(h.recheckBy) - dayNo(datum);
    if (tageBis > annualWarningDays) continue;
    const wann = tageBis < 0 ? `seit ${plural(-tageBis, 'Tag', 'Tagen')} überschritten` : tageBis === 0 ? 'heute' : `in ${plural(tageBis, 'Tag', 'Tagen')}`;
    const tickers = [h.ticker, ...(h.listingAliases || [])], name = tickers.map(t => byTicker.get(t)?.n).find(Boolean);
    zeilen.push(`Frist ${de(h.recheckBy)} (${wann}): Die zurückgehaltenen Kennzahlen von ${name ? `${name} (${tickers.join(', ')})` : tickers.join(', ')} bleiben auch danach leer, bis sie jemand gegen die Meldungen der Firma geprüft und den Eintrag ${h.caseId} entfernt hat.`);
  }
  return { zeilen, faellt, leerVorFrist, ungueltig };
}

// Drift (ANDG, 05.12.2026): a market-cap hand-table row matches the vendor value only within 3 % of one of its counts. When
// the vendor's count moves further (ANDG Class A 18.54 -> 19.73 M), the share-count row turns 'stale' and
// the pull keeps the known-wrong vendor value with a warning buried in the shard log. This names every such row in the run.
const { applyAdsHandTable, applyShareCountTable, SHARE_COUNT_TOLERANCE } = require('./ads-hand-table.js');
const HAND_SOURCES = new Set(['hand-table:shares', 'hand-table:ads', 'hand-table:market-cap-hold']);
const NOT_DRIFT = /^(marketCap\/price|asOf )/; // missing inputs or a row not yet valid: not measurable, no drift
const zahl = n => Math.round(n).toLocaleString('de-DE');
// A deviation printed next to its limit: one decimal, more only while the rounded figure would not exceed the limit, so a
// violating value never reads as the limit itself (3,0 % next to "erlaubt sind 3 %"). Last resort: round up at 6 decimals.
function prozentText(pct, grenzePct) {
  let nk = 1;
  while (nk < 6 && pct > grenzePct && Number(pct.toFixed(nk)) <= grenzePct) nk++;
  const wert = pct > grenzePct && Number(pct.toFixed(nk)) <= grenzePct ? Math.ceil(pct * 1e6) / 1e6 : Number(pct.toFixed(nk));
  return wert.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 6 });
}
const mio = v => `${Math.round(v / 1e6).toLocaleString('de-DE')} Mio. USD`;

/**
 * Does the production guard hold this strict row's market cap on this snapshot copy? Only rows identical to the guard's own
 * table can be asked; the guard works on its module table, and its overdue warning belongs to the deadline report.
 * @param {object} snap Snapshot copy with the vendor value restored (mutated).
 * @param {string} ticker Row ticker.
 * @param {object} row Hand-table row under test.
 * @returns {string|null} Null when the guard does not hold the value; else one German sentence without parentheses: the cause
 *   derived from the inputs the guard uses (data day missing, data day after reviewBy, else no USD price proven), or "nicht
 *   prüfbar" when the guard could not be loaded. The guard is loaded here, not at module load: it validates the whole hand table
 *   when loaded and would crash callers that only need their own exit code for a broken table.
 */
function guardHaelt(snap, ticker, row) {
  if (row.withholdUnverified !== true) return null;
  let guard;
  try { guard = require('./market-cap-guard.js'); } catch (e) {
    return `nicht prüfbar, weil sich der Wächter nicht laden ließ: ${String(e.message).split(/\r?\n/)[0].replace(/[()]/g, '')}`;
  }
  if (JSON.stringify(guard.table[ticker]) !== JSON.stringify(row)) return null;
  const warn = console.warn;
  console.warn = () => {};
  try {
    if (guard.applyMarketCapGuard(snap).status !== 'withheld') return null;
  } finally { console.warn = warn; }
  // Same inputs as the guard: observed day = marketCap.asOf or meta.asOf; the USD proof is the remaining case.
  const observed = /^\d{4}-\d{2}-\d{2}/.exec(snap.marketCap?.asOf || snap.meta?.asOf || '')?.[0];
  const ursache = !observed ? 'der Datentag fehlt' : observed > row.reviewBy ? `die Frist ${de(row.reviewBy)} überschritten ist`
    : guard.quoteBeforeExDate(snap, row) ? `nicht belegt ist, dass der Kurs schon nach dem Aktiensplit vom ${de(row.quoteFrom)} gilt` : 'kein Kurs in USD belegt ist';
  return `die Zahl passt, aber der Wächter hält den Börsenwert zurück, weil ${ursache}`;
}

/**
 * Re-runs every market-cap hand-table row (share count and ADS) against today's vendor value with the production appliers
 * and lists each row whose match condition no longer holds (report only; nothing is written).
 * @param {{tabelle: object, adsTabelle?: object, lese: function(string): (object|null), universum?: object[]}} opts tabelle:
 *   parsed share-count table; adsTabelle: parsed ADS table; lese: ticker -> today's snapshot or null; universum: filter rows.
 * @returns {{driftend: object[] (ADS rows carry kursMalAktien = marketCap / (price x vendor count) and zaehltStammaktien = the vendor still counts ordinary shares, not ADS equivalents; both null for share-count rows), nichtMessbar: {ticker: string, grund: string}[], geprueft: number, zeilen: string[]}}
 */
function drift({ tabelle, adsTabelle = {}, lese, universum = [] }) {
  const reihen = [
    ...Object.entries(tabelle || {}).filter(([k, r]) => !k.startsWith('_') && r && typeof r === 'object').map(([t, r]) => ({ t, r, art: 'shares' })),
    ...Object.entries(adsTabelle || {}).filter(([k, r]) => !k.startsWith('_') && r && typeof r === 'object').map(([t, r]) => ({ t, r, art: 'ads' })),
  ];
  const driftend = [], nichtMessbar = [];
  for (const { t, r, art } of reihen) {
    const snap = lese(t);
    if (!snap?.marketCap) { nichtMessbar.push({ ticker: t, grund: 'kein Snapshot mit Börsenwert' }); continue; }
    const copy = structuredClone(snap), mc = copy.marketCap;
    // Undo a stored correction or hold: the vendor value is what the row has to recognise again.
    if (HAND_SOURCES.has(mc.source)) {
      if (!Number.isFinite(mc.yahooValue)) { nichtMessbar.push({ ticker: t, grund: 'Anbieterwert nicht gespeichert' }); continue; }
      Object.assign(mc, { value: mc.yahooValue, source: 'vendor' });
    }
    const shown = Number.isFinite(snap.marketCap.value) ? snap.marketCap.value : null;
    const price = copy.price?.regularMarketPrice;
    const vorGuard = structuredClone(copy);
    const res = art === 'ads' ? applyAdsHandTable(copy, t, price, { [t]: r }) : applyShareCountTable(copy, t, price, { [t]: r });
    if (res.status !== 'stale') {
      // A withholdUnverified row of the real table goes through lib/market-cap-guard.js in production, which also withholds it
      // past reviewBy or without a USD price. A row the guard holds is never "fine", whatever its share count says.
      const gh = art === 'shares' ? guardHaelt(vorGuard, t, r) : null;
      if (gh) nichtMessbar.push({ ticker: t, grund: gh });
      continue;
    }
    if (NOT_DRIFT.test(res.reason)) { nichtMessbar.push({ ticker: t, grund: res.reason }); continue; }
    const anbieter = art === 'ads' ? (copy.meta?.impliedSharesOutstanding || copy.meta?.sharesOutstanding) : mc.value / price;
    const zahlen = art === 'ads' ? [r.yahooOrdinaryShares] : [r.shares, ...(r.alsoRightShares || []), ...r.wrongShares];
    const naechste = zahlen.reduce((a, b) => (Math.abs(Math.log(anbieter / b)) < Math.abs(Math.log(anbieter / a)) ? b : a));
    const boards = universum.filter(u => u.t === t && u.b).map(u => `${BOARDS[u.b] || u.b} Rang ${u.rk}`);
    driftend.push({ ticker: t, name: universum.find(u => u.t === t)?.n || snap.meta?.name || null, tabelle: art, feld: 'marketCap',
      zeilenwert: naechste, anbieterwert: Math.round(anbieter), abweichungPct: Math.round((anbieter / naechste - 1) * 1000) / 10,
      abweichungRohPct: Math.abs(anbieter / naechste - 1) * 100, // unrounded: what the applier decides on (the vendor count is rounded for display)
      gezeigt: shown, zurueckgehalten: shown === null, boards, withholdUnverified: r.withholdUnverified === true,
      // ADS rows also go stale when marketCap != price x shares with a matching count: then the count is not the cause.
      kursMalAktien: art === 'ads' ? mc.value / (price * anbieter) : null,
      // Same test as applyAdsHandTable (ordinaryScale): does the vendor still count ordinary shares, not ADS equivalents?
      zaehltStammaktien: art === 'ads' ? Math.abs(Math.log(anbieter / r.yahooOrdinaryShares)) < Math.log(r.ordinaryPerAds) / 2 : null });
  }
  const zeilen = driftend.map(d => {
    const was = d.tabelle === 'ads' ? `ADS-Handtabelle, erwartete Anbieterzahl ${zahl(d.zeilenwert)} Stammaktien`
      : `Aktienzahl-Handtabelle, nächste Zeilenzahl ${zahl(d.zeilenwert)} Aktien`;
    const folge = d.zurueckgehalten ? 'Der Börsenwert bleibt leer' : `Gezeigt wird der unkorrigierte Anbieterwert ${mio(d.gezeigt)}`;
    // ADS rows stop applying for two reasons only (ads-hand-table.js): marketCap != price x count beyond the tolerance, or the
    // vendor no longer counts ordinary shares. Share-count rows stop when the count leaves the tolerance band.
    const tol = `${Math.round(SHARE_COUNT_TOLERANCE * 100)} %`;
    // Both ADS causes can hold at once; each one that holds is named. Every percent next to the limit goes through prozentText.
    const grenzePct = SHARE_COUNT_TOLERANCE * 100;
    const faktorGrund = () => {
      const pct = Math.abs(d.kursMalAktien - 1) * 100;
      return `Der Börsenwert des Anbieters liegt ${prozentText(pct, grenzePct)} % ${d.kursMalAktien > 1 ? 'über' : 'unter'} Kurs mal Aktienzahl (${zahl(d.anbieterwert)}), mehr als die erlaubten ${tol}`;
    };
    const zahlTeil = `nicht mehr Stammaktien, sondern heute ${zahl(d.anbieterwert)} statt rund ${zahl(d.zeilenwert)}`;
    const faktorFalsch = Math.abs(d.kursMalAktien - 1) > SHARE_COUNT_TOLERANCE;
    const grund = d.tabelle !== 'ads'
      ? `Der Anbieter rechnet heute mit ${zahl(d.anbieterwert)}, ${prozentText(d.abweichungRohPct, grenzePct)} % daneben (erlaubt sind ${tol})`
      : faktorFalsch ? faktorGrund() + (d.zaehltStammaktien ? '' : `; außerdem zählt der Anbieter ${zahlTeil}`)
        : `Der Anbieter zählt ${zahlTeil}`;
    return `Handtabelle greift nicht mehr: ${d.name || d.ticker} (${d.ticker}), Feld Börsenwert (${was}): ${grund}. ${folge}; ` +
      `${d.boards.length ? `betroffen: ${d.boards.join(' und ')}` : 'auf keinem Board'}. Zeile mit der neuesten Pflichtmeldung neu belegen oder entfernen.`;
  });
  if (nichtMessbar.length) zeilen.push(`Nicht messbar heute (${nichtMessbar.length} Zeilen der Börsenwert-Handtabellen): ${nichtMessbar.map(n => `${n.ticker} (${n.grund})`).join(', ')}.`);
  return { driftend, nichtMessbar, geprueft: reihen.length, zeilen };
}

module.exports = { fristen, faelle, drift };

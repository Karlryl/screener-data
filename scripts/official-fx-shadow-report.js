#!/usr/bin/env node
'use strict';
/**
 * Compare the official exchange rate with the rate the pipeline used on one frozen day.
 * Read only; prints Markdown (or JSON with --json). The pipeline rates appear here only to
 * describe the difference, never as input to an official number.
 *
 * Usage: node scripts/official-fx-shadow-report.js --snapshots DIR --live DIR --day YYYY-MM-DD
 *        [--pipeline-fx fx-rates.json] [--store external-data/official-fx.json] [--json]
 */
const fs = require('fs');
const path = require('path');
const fx = require('../lib/official-fx.js');

const BANDS = [0.005, 0.02];
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

/** Tickers shown on any board in a live export folder (large boards and small caps). */
function boardTickers(liveDir) {
  const set = new Set();
  for (const name of fs.readdirSync(path.join(liveDir, 'full'))) {
    const j = readJson(path.join(liveDir, 'full', name));
    for (const r of [...j.profitable, ...j.unprofitable]) set.add(r.ticker);
  }
  for (const r of readJson(path.join(liveDir, 'smallcap', 'overview.json')).rows) set.add(r.ticker);
  return set;
}

/**
 * The two currency legs of a snapshot and the factor the pipeline applied to each.
 * applied = null means the snapshot does not say, so the leg is counted as not comparable.
 */
function legs(meta) {
  const reporting = meta.reportingCurrencyOriginal || null;
  const trading = meta.tradingCurrencyOriginal || meta.tradingCurrency || null;
  const applied = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  let tradingApplied = applied(meta.tradingFxRateApplied);
  if (tradingApplied === null && trading === 'USD') tradingApplied = 1;
  if (tradingApplied === null && trading === reporting) tradingApplied = applied(meta.fxRateApplied);
  return {
    reporting: { currency: reporting, applied: applied(meta.fxRateApplied) },
    price: { currency: trading, applied: tradingApplied },
  };
}

function build({ metas, board, table, day, pipelineRates }) {
  const currencies = {};
  const row = (c) => currencies[c] || (currencies[c] = {
    reporting: 0, price: 0, reportingBoard: 0, priceBoard: 0, listings: 0, boardListings: 0,
  });
  const zero = () => ({ comparable: 0, notComparable: 0, noOfficial: 0, over: BANDS.map(() => 0) });
  const moves = { all: { reporting: zero(), price: zero(), either: zero() }, board: { reporting: zero(), price: zero(), either: zero() } };
  const statement = { listings: 0, board: 0 };
  let listings = 0;
  let boardListings = 0;

  for (const meta of metas) {
    listings++;
    const onBoard = board.has(meta.ticker);
    if (onBoard) boardListings++;
    if (meta.statementCurrencyOriginal) { statement.listings++; if (onBoard) statement.board++; }
    const own = new Set();
    const state = {};
    for (const [name, leg] of Object.entries(legs(meta))) {
      const c = leg.currency;
      let ratio = null;
      let missing = false;
      if (c) {
        row(c)[name]++;
        if (onBoard) row(c)[name + 'Board']++;
        own.add(c);
        const official = fx.usdPerUnit(c, day, table);
        if (!official.ok) missing = true;
        else if (leg.applied !== null) ratio = official.usdPerUnit / leg.applied - 1;
      }
      state[name] = { ratio, missing };
    }
    for (const c of own) { row(c).listings++; if (onBoard) row(c).boardListings++; }

    const known = [state.reporting, state.price].filter((s) => s.ratio !== null).map((s) => Math.abs(s.ratio));
    const bothKnown = known.length === 2;
    state.either = {
      ratio: known.length && (bothKnown || Math.max(...known) > BANDS[BANDS.length - 1]) ? Math.max(...known) : null,
      missing: state.reporting.missing || state.price.missing,
    };
    for (const scope of onBoard ? ['all', 'board'] : ['all']) {
      for (const [name, s] of Object.entries(state)) {
        const m = moves[scope][name];
        if (s.missing) m.noOfficial++;
        else if (s.ratio === null) m.notComparable++;
        else {
          m.comparable++;
          BANDS.forEach((band, i) => { if (Math.abs(s.ratio) > band) m.over[i]++; });
        }
      }
    }
  }

  const table2 = Object.keys(currencies).sort((a, b) => currencies[b].listings - currencies[a].listings).map((c) => {
    const official = fx.usdPerUnit(c, day, table);
    const major = /^gbpence$/i.test(c) ? 'GBP' : (fx.SUBUNITS[c] || c);
    const raw = pipelineRates ? pipelineRates[major] : undefined;
    const pipeline = typeof raw === 'number' && raw > 0 ? (major === c ? raw : raw / 100) : null;
    return {
      currency: c,
      official: official.ok ? official.usdPerUnit : null,
      source: official.ok ? official.source : null,
      rateDate: official.ok ? official.rateDate : null,
      reason: official.ok ? null : official.reason,
      pipeline,
      diff: official.ok && pipeline ? pipeline / official.usdPerUnit - 1 : null,
      ...currencies[c],
    };
  });
  const known = new Set(metas.map((m) => m.ticker));
  const boardWithoutSnapshot = [...board].filter((t) => !known.has(t)).length;
  return { day, listings, boardListings, boardWithoutSnapshot, statement, currencies: table2, moves };
}

function markdown(r) {
  const num = (v) => (v === null ? '-' : Number(v.toPrecision(6)).toString());
  const pct = (v) => (v === null ? '-' : (v * 100).toFixed(2) + ' %');
  const out = [
    `# Official FX vs pipeline FX, ${r.day} (shadow)`,
    '',
    `Listings (snapshots): ${r.listings}, on a board: ${r.boardListings}. Level: listings, not firms.`,
    `Board tickers without a snapshot in this folder (not measured): ${r.boardWithoutSnapshot}.`,
    'official / pipeline = US dollars per unit. diff = pipeline / official - 1.',
    '"rep" = listings reporting in the currency, "price" = listings quoted in it (board count in brackets).',
    '',
    '| Currency | official | source | rate date | pipeline | diff | rep (board) | price (board) |',
    '|---|---|---|---|---|---|---|---|',
    ...r.currencies.map((c) => `| ${c.currency} | ${num(c.official)} | ${c.source || c.reason} | ${c.rateDate || '-'} | ${num(c.pipeline)} | ${pct(c.diff)} | ${c.reporting} (${c.reportingBoard}) | ${c.price} (${c.priceBoard}) |`),
  ];
  const without = r.currencies.filter((c) => c.official === null);
  out.push('', `## Currencies without an official rate: ${without.length} of ${r.currencies.length}`, '',
    ...without.map((c) => `- ${c.currency}: ${c.listings} listings (${c.boardListings} on a board), ${c.reason}`));
  out.push('', '## Listings whose stored US dollar amounts would move', '',
    'Stored factor of the snapshot (meta.fxRateApplied / tradingFxRateApplied) against the official rate of the day.',
    'The reporting factor dates from the last fundamentals pull, so it includes that age.',
    '', `| Scope | leg | comparable | > ${BANDS[0] * 100} % | > ${BANDS[1] * 100} % | no official rate | not comparable |`, '|---|---|---|---|---|---|---|');
  for (const [scope, set] of Object.entries(r.moves)) {
    for (const [leg, m] of Object.entries(set)) {
      out.push(`| ${scope} | ${leg} | ${m.comparable} | ${m.over[0]} | ${m.over[1]} | ${m.noOfficial} | ${m.notComparable} |`);
    }
  }
  out.push('', `Listings with a statement-currency hand-table factor (own series factor, not compared): ${r.statement.listings} (${r.statement.board} on a board).`);
  return out.join('\n') + '\n';
}

if (require.main === module) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : fallback;
  };
  const snapshots = arg('--snapshots');
  const live = arg('--live');
  const day = arg('--day');
  if (!snapshots || !live || !day) {
    console.error('usage: --snapshots DIR --live DIR --day YYYY-MM-DD [--pipeline-fx F] [--store F] [--json]');
    process.exit(2);
  }
  const root = path.join(__dirname, '..');
  const metas = [];
  for (const f of fs.readdirSync(snapshots)) {
    if (!f.endsWith('.json')) continue;
    const meta = readJson(path.join(snapshots, f)).meta;
    if (meta && meta.ticker) metas.push(meta);       // index files carry no meta
  }
  const report = build({
    metas, day,
    board: boardTickers(live),
    table: readJson(arg('--store', path.join(root, 'external-data', 'official-fx.json'))),
    pipelineRates: readJson(arg('--pipeline-fx', path.join(root, 'fx-rates.json'))).rates,
  });
  process.stdout.write(process.argv.includes('--json') ? JSON.stringify(report, null, 1) + '\n' : markdown(report));
}

module.exports = { build, legs, markdown, boardTickers };

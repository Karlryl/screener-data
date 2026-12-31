'use strict';
/**
 * Read the frozen official-share outputs and SEC monthly covers; write only a shadow size report.
 * No vendor company figure enters sizeEvidence or sizeProof; today's vendor value is attached afterwards. One exception, only with --class-rights:
 * it can empty a value by class rights (lib/share-class-rights.js), as an alarm. It never becomes one.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { coversOf, symbolKey } = require('../lib/sec-official-shares.js');
const { boundPossible, sizeEvidence, sizeProof } = require('../lib/official-size.js');
const { ownSharesOf, applyOwnShares, proveClasses } = require('../lib/sec-cover-own-shares.js');
const { applyNewShares } = require('../lib/sec-new-shares.js');
const { inStartList } = require('../lib/us-start-list.js');
const { averageShares, shareCountGap, applyShareCountGap } = require('../lib/share-count-check.js');
const { valueByRights, labelByRights, listedOnly, listedSharesOf } = require('../lib/share-class-rights.js');
const CLAIMS = require('../configs/share-class-rights.json').firms; // of these only `unitsBeside`; the rights need --class-rights
const GAP_PROOFS = require('../configs/share-count-gaps.json').firms;

const count = (rows, key) => rows.reduce((out, row) => { const name = key(row); out[name] = (out[name] || 0) + 1; return out; }, {});
const amount = (evidence) => evidence.marketCap.value ?? evidence.marketCapLowerBound?.value ?? null;
const STATES = ['not-found', 'unclear', 'included', 'excluded', 'none'];   // a firm takes the first that one of its classes has

/** The one price of a listing in the store: value, currency and day of its own share class; where the cover names no such class, currency and day come from the price store (`quote`), else they stay empty. */
function listingPrice(row) {
  const own = (row.classes || []).find((c) => c.symbols?.includes(symbolKey(row.ticker)) && c.price === row.price);
  return Number.isFinite(row.price) ? { value: row.price, currency: own?.currency || row.currency || row.quote?.currency || null, day: own?.priceDay || row.priceDay || row.quote?.day || null } : null;
}

/** What the inputs show about a share count that changed between its own day and the data day; null fields mean not looked at, never "unchanged". */
const sinceCount = (row, issues) => ({ countDay: row.asOf || null, corporateAction: /^corporate-action-after-count:(.+)$/.exec(row.reason || '')?.[1] || null, newShares: issues?.result || null, filings: row.issueSigns || null });

/** Reads the passages of sec-cover-text-fetch.js and judges every firm whose amount depends on its cover count. */
function coverCheck(file, records) {
  const entries = new Map(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).map((entry) => [entry.cik, entry]));
  const checked = new Map();
  for (const [cik, record] of records) {
    if (record.value === null && !boundPossible(record)) continue;
    const entry = entries.get(cik);
    if (!entry) { checked.set(cik, { record: { ...record, value: null, reason: 'cover-not-read' }, state: 'not-read', own: [] }); continue; }
    const own = (record.classes || []).map((row) => {
      const read = entry.accn === record.accn && entry.classes.find((c) => c.class === row.class && c.value === row.value);
      return read ? ownSharesOf(read.passage, entry.classes).find((o) => o.class === row.class) : { class: row.class, state: 'not-found' };
    });
    const state = STATES.find((name) => own.some((o) => o.state === name)) || 'not-found';
    checked.set(cik, { record: applyOwnShares(proveClasses(record, entry.classes), own), state, own, url: entry.url, before: record });
  }
  return checked;
}

function main(argv) {
  const names = new Map([['--shares', 'shares'], ['--fsn', 'fsn'], ['--as-of', 'asOf'], ['--floor', 'floor'], ['--out', 'out'], ['--cover', 'cover'], ['--new-shares', 'newShares'], ['--facts', 'facts'], ['--class-rights', 'classRights']]);
  const opt = {};
  if (argv.length % 2) { console.error('Incomplete arguments'); return 2; }
  for (let i = 0; i < argv.length; i += 2) {
    if (!names.has(argv[i]) || opt[names.get(argv[i])] !== undefined) { console.error('Wrong argument: ' + argv[i]); return 2; }
    opt[names.get(argv[i])] = argv[i + 1];
  }
  if (['shares', 'fsn', 'asOf', 'floor', 'out'].some((key) => opt[key] === undefined) || !/^\d{4}-\d{2}-\d{2}$/.test(opt.asOf) || !Number.isFinite(Number(opt.floor)) || Number(opt.floor) < 0) { console.error('Required: --shares --fsn --as-of YYYY-MM-DD --floor USD --out'); return 2; }
  // A value by class rights builds on the checks of own shares and of shares issued after the count; without them it could be too high or too low.
  if (opt.classRights !== undefined && (opt.cover === undefined || opt.newShares === undefined)) { console.error('--class-rights needs --cover and --new-shares'); return 2; }
  const floor = Number(opt.floor);
  const source = JSON.parse(fs.readFileSync(path.join(opt.shares, 'listings.json'), 'utf8'));
  const previous = JSON.parse(fs.readFileSync(path.join(opt.shares, 'report.json'), 'utf8'));
  const firms = zlib.gunzipSync(fs.readFileSync(path.join(opt.shares, 'shares.ndjson.gz'))).toString('utf8').trim().split('\n').map((line) => JSON.parse(line));
  if (!Array.isArray(source) || !Array.isArray(firms) || previous.asOf !== opt.asOf || !Number.isInteger(previous.board?.listings)) throw new Error('Inconsistent share input or data day');
  const wanted = new Set(source.map((row) => row.accn).filter(Boolean));
  const decimalsByCount = new Map();
  const months = fs.readdirSync(opt.fsn).filter((file) => /^\d{4}-\d{2}\.json\.gz$/.test(file)).sort();
  if (!months.length) throw new Error('No FSN months found');
  for (const month of months) {
    const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(opt.fsn, month))));
    if (!Array.isArray(data.sub) || !Array.isArray(data.num) || !Array.isArray(data.txt) || !Array.isArray(data.dim)) throw new Error('Invalid FSN month: ' + month);
    for (const covers of coversOf(data).values()) for (const cover of covers) if (wanted.has(cover.accn)) for (const row of cover.counts) {
      const key = [cover.accn, row.class, row.asOf, row.value].join('|');
      if (decimalsByCount.has(key) && decimalsByCount.get(key) !== row.decimals) throw new Error('Contradictory filed decimals: ' + key);
      decimalsByCount.set(key, row.decimals);
    }
  }
  const firmByCik = new Map(firms.map((firm) => [firm.cik, firm]));
  const covered = opt.cover === undefined ? null : coverCheck(opt.cover, new Map(source.filter((row) => row.cik).map((row) => [row.cik, firmByCik.get(row.cik) || row])));
  // Per CIK the result of lib/sec-new-shares.js combineFirm; a firm without an entry is left as it is.
  const issued = opt.newShares === undefined ? null : new Map(Object.entries(JSON.parse(fs.readFileSync(opt.newShares, 'utf8'))));
  const emptied = new Map();
  // Count against the firm's own average of the newest quarter, from the company facts on disk; without --facts nothing is compared.
  const gaps = opt.facts === undefined ? null : new Map();
  if (gaps && !fs.readdirSync(opt.facts).some((file) => file.endsWith('.json.gz'))) throw new Error('No company facts in ' + opt.facts);
  // Off without --class-rights <configs/share-class-rights.json>: a method Codex has not decided yet.
  const proofs = opt.classRights === undefined ? null : JSON.parse(fs.readFileSync(opt.classRights, 'utf8')).firms, rights = new Map();
  if (opt.classRights !== undefined && !Object.keys(proofs || {}).length) throw new Error('No firms in ' + opt.classRights);
  // One firm, one answer: the other source is asked for every listing of a class with a price of its own, not for the listing at hand.
  const othersOf = (record) => {
    const rows = source.filter((row) => row.cik === record.cik), symbols = new Set((record.classes || []).filter((c) => c.price > 0).flatMap((c) => c.symbols || []));
    const priced = rows.filter((row) => symbols.has(row.ticker));
    return (priced.length ? priced : rows).map((row) => row.today);
  };
  const withRights = (record) => {
    const valued = valueByRights(record, proofs[record.cik], opt.asOf, othersOf(record));
    if (valued === record) return record;
    const odd = Number.isFinite(valued.value) && gaps && gapOf(valued).state === 'count-gap-unexplained';
    const why = odd ? 'count-gap-unexplained' : valued.rightsReason;
    rights.set(record.cik, why || 'valued');
    return why ? { ...record, rightsReason: why } : valued;   // without a value the reason and the lower bound of before stay
  };
  const gapOf = (record) => {
    if (!gaps.has(record.cik)) {
      const file = path.join(opt.facts, record.cik + '.json.gz');
      const facts = fs.existsSync(file) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(file))) : null;
      gaps.set(record.cik, facts ? shareCountGap(record, averageShares(facts, opt.asOf), GAP_PROOFS[record.cik]) : { state: 'no-facts-file', ratio: null });
    }
    return gaps.get(record.cik);
  };
  const decisions = source.map((row) => {
    const firm = firmByCik.get(row.cik);
    if (row.cik && !firm) throw new Error('Firm missing from shares input: ' + row.ticker);
    // Whitelist the official result: today, shares, impliedShares and listing price are never decision inputs (today only as the alarm of withRights).
    const official = (input) => ({ cik: input.cik, value: input.value, reason: input.reason, classes: input.classes, accn: input.accn, form: input.form, filed: input.filed, asOf: input.asOf, unverifiedSince: input.unverifiedSince, ageDays: input.ageDays, issueSigns: input.issueSigns, ...(input.against && { against: input.against }), ...(input.oldCountIsLow && { oldCountIsLow: true }), ...(input.byRight && { byRight: input.byRight }) });
    const prior = sizeEvidence(official(row), { asOf: opt.asOf, decimalsByCount });
    if (prior.marketCap.value !== (row.value ?? null) || (prior.marketCap.value === null && prior.marketCap.reason !== row.reason)) throw new Error('Prior official value/reason changed: ' + row.ticker);
    const checked = covered?.get(row.cik)?.record || proveClasses(firm || row);
    const firmIssues = issued?.get(row.cik);
    const counted = firmIssues ? applyNewShares(checked, firmIssues) : checked;
    const settled = proofs && counted.cik ? withRights(firmIssues ? counted : { ...counted, newShares: { result: 'not-checked', issues: [] } }) : counted;
    const current = listedOnly(gaps && settled.cik && settled.classes?.length ? applyShareCountGap(settled, gapOf(settled)) : settled, CLAIMS[row.cik]);
    if (Number.isFinite(checked.value) && counted.value === null && inStartList(row)) emptied.set(row.cik, { ticker: row.ticker, board: row.board || null, state: firmIssues.result, valueBefore: checked.value, issues: firmIssues.issues.map((issue) => ({ shares: issue.shares, date: issue.date, url: issue.url })) });
    const evidence = listedSharesOf(labelByRights(sizeEvidence(official(current), { asOf: opt.asOf, decimalsByCount }), current), current);
    if (evidence.cik !== (row.cik || null)) throw new Error('Size record of another firm: ' + row.ticker);
    if (evidence.marketCap.value !== null && evidence.marketCapLowerBound !== null) throw new Error('Full value and bound overlap: ' + row.ticker);
    return { ticker: row.ticker, name: row.name, board: row.board || null, cik: row.cik || null, evidence, proof: sizeProof(evidence, { floorUsd: floor }), ...(row.start && { start: true }) };
  });
  // The decision is final before today's vendor value is read from the frozen listing rows.
  const listings = decisions.map((decision, index) => ({ ...decision, today: source[index].today ?? null, price: listingPrice(source[index]), sinceCount: sinceCount(source[index], issued?.get(source[index].cik)) }));
  const board = listings.filter((row) => inStartList(row) && row.cik);
  if (board.length !== previous.board.listings) throw new Error('Board count differs from the frozen source report: ' + board.length);
  const buckets = { fullAbove: 0, fullUnder: 0, boundAbove: 0, boundUnder: 0, withoutAmount: 0 };
  for (const row of board) {
    const cap = row.evidence.marketCap.value, bound = row.evidence.marketCapLowerBound?.value;
    const key = cap !== null ? (cap >= floor ? 'fullAbove' : 'fullUnder') : bound !== undefined ? (bound >= floor ? 'boundAbove' : 'boundUnder') : 'withoutAmount';
    buckets[key]++;
  }
  if (Object.values(buckets).reduce((a, b) => a + b, 0) !== board.length) throw new Error('Board categories do not add up');
  const brief = (row) => ({ ticker: row.ticker, name: row.name, board: row.board, official: amount(row.evidence), kind: row.evidence.marketCap.value !== null ? 'market-value' : row.evidence.marketCapLowerBound ? 'lower-bound' : null, today: row.today, reason: row.proof.reason });
  const inToday = (row) => Number.isFinite(row.today) && row.today >= floor;
  const inOfficial = (row) => row.proof.status === 'proven-at-least-floor';
  const comingIn = listings.filter((row) => !inToday(row) && inOfficial(row)).map(brief);
  const droppingOut = listings.filter((row) => inToday(row) && row.proof.reason === 'listed-value-under-floor').map(brief);
  const unproven = board.filter((row) => row.proof.status === 'not-proven');
  const assumed = [...new Map(listings.filter((row) => row.evidence.marketCapLowerBound?.classes.some((part) => part.roundingBasis === 'trailing-zeros-assumed')).map((row) => [row.cik || row.ticker, row])).values()].map((row) => ({ ticker: row.ticker, name: row.name, bound: row.evidence.marketCapLowerBound.value, classes: row.evidence.marketCapLowerBound.classes.filter((part) => part.roundingBasis === 'trailing-zeros-assumed').map((part) => ({ class: part.class, count: part.count, countLow: part.countLow })) }));
  const report = { asOf: opt.asOf, floorUsd: floor, inputListings: source.length, baselineValueReasonPreserved: decisions.length, board: { listings: board.length, ...buckets, notProvenTotal: unproven.length, notProvenByReason: count(unproven, (row) => row.proof.reason) }, transitions: { comingIn, droppingOut }, trailingZerosAssumed: { firms: assumed.length, list: assumed } };
  if (covered) {
    const onBoard = [...new Map(board.map((row) => [row.cik, row])).values()].filter((row) => covered.has(row.cik));
    const deductions = onBoard.filter((row) => covered.get(row.cik).state === 'included' || covered.get(row.cik).own.some((o) => o.state === 'included')).map((row) => {
      const { own, url, before, record } = covered.get(row.cik);
      return { ticker: row.ticker, name: row.name, board: row.board, url, firmState: covered.get(row.cik).state, classes: own.filter((o) => o.state === 'included').map((o) => { const printed = before.classes.find((c) => c.class === o.class).value; return { class: o.class, printedCount: printed, ownShares: o.number, result: printed - o.number }; }), valueBefore: before.value, valueAfter: record.value, boundAfter: row.evidence.marketCapLowerBound?.value ?? null };
    });
    const firmsBy = (name) => onBoard.filter((row) => covered.get(row.cik).state === name).map((row) => row.ticker);
    report.cover = { boardFirms: onBoard.length, states: count(onBoard, (row) => covered.get(row.cik).state), tickersByState: Object.fromEntries(['not-found', 'unclear', 'excluded'].map((name) => [name, firmsBy(name)])), offBoardNotRead: [...covered].filter(([cik, c]) => c.state === 'not-read' && !onBoard.some((row) => row.cik === cik)).length, deductions };
  }
  if (issued) {
    const firmsOnBoard = [...new Set(board.map((row) => row.cik))].filter((cik) => issued.has(cik));
    report.newShares = { boardFirms: firmsOnBoard.length, states: count(firmsOnBoard, (cik) => issued.get(cik).result), emptied: [...emptied.values()] };
    for (const row of emptied.values()) row.boundAfter = listings.find((l) => l.ticker === row.ticker).evidence.marketCapLowerBound?.value ?? null;
  }
  report.unitsBeside = [...new Map(board.filter((row) => CLAIMS[row.cik]?.unitsBeside).map((row) => [row.cik, { ticker: row.ticker, listedSharesValue: row.evidence.listedSharesValue?.value ?? row.evidence.marketCap.value }])).values()];
  if (gaps) {
    const firmsOnBoard = [...new Map(board.filter((row) => gaps.has(row.cik)).map((row) => [row.cik, row])).values()];
    const held = firmsOnBoard.filter((row) => ['count-gap-unexplained', 'count-below-the-average'].includes(row.evidence.marketCap.reason));
    report.shareCountCheck = { boardFirms: firmsOnBoard.length, states: count(firmsOnBoard, (row) => gaps.get(row.cik).state), held: held.map((row) => ({ ticker: row.ticker, name: row.name, board: row.board, state: gaps.get(row.cik).state, ratio: gaps.get(row.cik).ratio })),
      notCompared: firmsOnBoard.filter((row) => ['not-compared', 'no-facts-file', 'average-in-another-unit'].includes(gaps.get(row.cik).state)).map((row) => ({ ticker: row.ticker, state: gaps.get(row.cik).state })) };
  }
  if (proofs) {
    const firmsOnBoard = [...new Map(board.filter((row) => rights.has(row.cik)).map((row) => [row.cik, row])).values()];
    report.classRights = { boardFirms: firmsOnBoard.length, states: count(firmsOnBoard, (row) => rights.get(row.cik)), withoutValue: firmsOnBoard.filter((row) => rights.get(row.cik) !== 'valued').map((row) => ({ ticker: row.ticker, reason: rights.get(row.cik) })) };
  }
  fs.mkdirSync(opt.out, { recursive: true });
  fs.writeFileSync(path.join(opt.out, 'listings.json'), JSON.stringify(listings) + '\n');
  fs.writeFileSync(path.join(opt.out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ board: report.board, transitions: { comingIn: comingIn.length, droppingOut: droppingOut.length }, trailingZerosAssumedFirms: assumed.length, baselineValueReasonPreserved: decisions.length }));
  return 0;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

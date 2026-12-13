'use strict';
// tests/smallcap-refill.test.js — standalone runner (assert + process.exit), no network.
// Guards the two repairs of 04.12.2026 in the small-cap list upkeep:
//   (a) scripts/refill-smallcap.js tops watchlist-smallcap.json back up to 500 from band
//       candidates. Without it the list only shrank and the collapse guard of the reconcile
//       turned smallcap-pull.yml red from 02.12. on (475 -> 471 refused).
//   (b) scripts/reconcile-smallcap.js hands a band leaver back to watchlist.json, so the main
//       pull covers it (CBIO, IBEX, NVCT were in neither universe on 04.12.).
// Run: node tests/smallcap-refill.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const F = require('../scripts/refill-smallcap.js');
const R = require('../scripts/reconcile-smallcap.js');
const { ueberspringtSmallcapTicker } = require('../pull-yahoo.js');
const { MAX_MCAP, MIN_MCAP } = require('../src/scoring/smallcap-route.js');

let fail = 0;
async function check(name, fn) {
  try { await fn(); console.log('  ok   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ': ' + (e && e.message || e)); }
}

const NOW = Date.parse('2026-12-04T12:00:00Z');
const fresh = new Date(NOW - 86400000).toISOString();
const members = (n) => Array.from({ length: n }, (_, i) => 'M' + String(i).padStart(3, '0'));
function snap(ticker, mcap, meta = {}) {
  return { identifier: { ticker }, meta: Object.assign({ ticker, name: ticker + ' Inc', sector: 'Technology',
    industry: 'Software - Application', region: 'US', exchangeName: 'NasdaqGS', asOf: fresh, fetchedAt: fresh }, meta),
  marketCap: { value: mcap, source: 'test', confidence: 0.9, asOf: fresh } };
}

(async () => {
  await check('(r1) fills exactly the free slots from inside the band, evenly spread, never a member', () => {
    const caps = new Map();
    for (let i = 0; i < 100; i++) caps.set('C' + i, MIN_MCAP + i * ((MAX_MCAP - MIN_MCAP) / 99)); // 300..800 Mio.
    caps.set('ABOVE', MAX_MCAP + 1); caps.set('BELOW', MIN_MCAP - 1); caps.set('M000', 500e6);
    const sel = F.selectRefill({ members: members(475), marketCaps: caps, listing: new Map(), target: 500,
      snapshotOf: () => null, classifyOpts: { maxAgeDays: 60, now: NOW } });
    assert.strictEqual(sel.need, 25);
    assert.strictEqual(sel.added.length, 25);
    const t = sel.added.map((x) => x.ticker);
    assert.ok(!t.includes('ABOVE') && !t.includes('BELOW') && !t.includes('M000'), t.join());
    assert.strictEqual(new Set(t).size, 25);
    for (const x of sel.added) assert.ok(x.marketCapUsd >= MIN_MCAP && x.marketCapUsd <= MAX_MCAP);
    // Spread over the band, not the 25 largest (those sit at the upper edge and leave again).
    const lo = Math.min(...sel.added.map((x) => x.marketCapUsd));
    assert.ok(lo < 350e6, 'picks stay at the top of the band, lowest ' + lo);
  });

  await check('(r2) no refill when the list is full; skips a second share class and reconcile removals', () => {
    const caps = new Map([['KELYB', 790e6], ['FUND', 700e6], ['GOOD', 600e6], ['OLD', 500e6]]);
    const listing = new Map([['KELYB', { name: 'Kelly Services, Inc. - Class B Common Stock' }],
      ['FUND', { name: 'Some Fund' }], ['GOOD', { name: 'Good Corp - Common Stock' }], ['OLD', { name: 'Old Inc' }]]);
    const snaps = { FUND: snap('FUND', 700e6, { delisted: true }) };
    const base = { members: members(497), memberNames: ['Kelly Services, Inc. - Class A Common Stock'],
      marketCaps: caps, listing, target: 500, snapshotOf: (t) => snaps[t] || null, classifyOpts: { maxAgeDays: 60, now: NOW } };
    const sel = F.selectRefill(base);
    assert.deepStrictEqual(sel.added.map((x) => x.ticker).sort(), ['GOOD', 'OLD']);
    assert.deepStrictEqual(sel.excluded.map((x) => x.ticker + ':' + x.grund).sort(), ['FUND:delisted', 'KELYB:gleicher-emittent']);
    assert.strictEqual(F.selectRefill(Object.assign({}, base, { members: members(500) })).added.length, 0);
  });

  await check('(r7) a removed shell with a file older than 60 days is not re-admitted (TACO path, review 04.12.)', () => {
    // The real TACO file pulled on 04.12.2026 (Berto Acquisition Corp., Shell Companies), 67 days later.
    const taco = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'evidence', 'smallcap-refill-2026-12-04',
      'snapshots-new', 'TACO.json'), 'utf8'));
    const later = Date.parse('2027-02-09T12:00:00Z');
    const opts = { maxAgeDays: 60, now: later };
    // Precondition: this is exactly the path the reconcile protects for an existing member (unchanged).
    assert.deepStrictEqual([R.classify(taco, opts).entscheidung, R.classify(taco, opts).grund], ['behalten', 'snapshot-veraltet']);
    const sel = F.selectRefill({ members: members(481), marketCaps: new Map([['TACO', 396e6], ['GOOD', 600e6]]),
      listing: new Map([['TACO', { name: 'Berto Acquisition Corp. - Class A Ordinary Shares' }], ['GOOD', { name: 'Good Corp' }]]),
      target: 500, snapshotOf: (t) => (t === 'TACO' ? taco : null), classifyOpts: opts });
    assert.deepStrictEqual(sel.added.map((x) => x.ticker), ['GOOD']);
    assert.deepStrictEqual(sel.excluded, [{ ticker: 'TACO', grund: 'nicht-operativ' }]);
  });

  // CLI path with injected listing/quotes on temp files.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scr-'));
  const wlFile = path.join(dir, 'wl.json');
  const writeList = (n) => fs.writeFileSync(wlFile, JSON.stringify({ _meta: { count: n }, stocks: members(n).map((t) => ({ ticker: t, name: t })) }, null, 2));
  const listing = new Map(Array.from({ length: 60 }, (_, i) => ['N' + i, { name: 'New ' + i + ' Corp' }]));
  const quote = async (batch) => batch.map((s) => ({ symbol: s, quoteType: 'EQUITY', currency: 'USD', marketCap: 310e6 + Number(s.slice(1)) * 8e6 }));
  async function runMain(extra, deps) {
    const argv = process.argv;
    const log = console.log, err = console.error;
    process.argv = ['node', 'refill', '--watchlist', wlFile, '--snapshots', path.join(dir, 'none'), ...extra];
    console.log = console.error = () => {};
    try { return await F.main(Object.assign({ fetchListing: async () => listing, quote, now: NOW }, deps)); }
    finally { process.argv = argv; console.log = log; console.error = err; }
  }
  await check('(r3) main() writes 475 -> 500 with _meta.count; --dry-run writes nothing', async () => {
    writeList(475);
    const before = fs.readFileSync(wlFile, 'utf8');
    assert.strictEqual(await runMain(['--dry-run']), 0);
    assert.strictEqual(fs.readFileSync(wlFile, 'utf8'), before);
    assert.strictEqual(await runMain([]), 0);
    const wl = JSON.parse(fs.readFileSync(wlFile, 'utf8'));
    assert.strictEqual(wl.stocks.length, 500);
    assert.strictEqual(wl._meta.count, 500);
    assert.strictEqual(wl.lastRefillAdded.length, 25);
    assert.ok(wl.stocks.slice(475).every((e) => e.added_via === 'smallcap-refill' && /^N\d+$/.test(e.ticker)));
  });
  // Source failures add NOTHING (review 04.12.: a partial listing filled 475 -> 500, one failed
  // quote batch next to a good one filled 475 -> 476). Green with a warning, see the script header.
  async function sourceFailure(deps, fehler) {
    writeList(475);
    const before = fs.readFileSync(wlFile, 'utf8');
    const rep = path.join(dir, 'rep-' + fehler + '.json');
    assert.strictEqual(await runMain(['--report', rep], deps), 0);
    assert.strictEqual(fs.readFileSync(wlFile, 'utf8'), before, 'list changed despite ' + fehler);
    const r = JSON.parse(fs.readFileSync(rep, 'utf8'));
    assert.strictEqual(r.fehler, fehler);
    assert.strictEqual(r.geschrieben, false);
  }
  await check('(r4) an empty listing adds nothing', () => sourceFailure({ fetchListing: async () => new Map() }, 'listing-leer'));
  await check('(r5) an incomplete listing adds nothing, even with enough candidates', () => {
    const partial = new Map(listing); partial.partial = true;
    return sourceFailure({ fetchListing: async () => partial }, 'listing-unvollstaendig');
  });
  await check('(r6) one failed 200-batch next to a good one adds nothing', () => {
    const big = new Map(Array.from({ length: 300 }, (_, i) => ['N' + i, { name: 'New ' + i + ' Corp' }]));
    let call = 0;
    const flaky = async (batch) => { if (call++ === 0) throw new Error('Failed validation'); return quote(batch); };
    return sourceFailure({ fetchListing: async () => big, quote: flaky }, 'quote-batch-fehler');
  });

  // Reconcile with band exits: the 02.12. situation and the hand-back.
  function fixture(n, leavers, mainTickers) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'scr-rc-'));
    const sd = path.join(base, 'snaps'); fs.mkdirSync(sd);
    const stocks = members(n).map((t) => ({ ticker: t, yahoo_symbol: t, name: t + ' Inc' }));
    for (const t of leavers) {
      stocks.push({ ticker: t, yahoo_symbol: t, name: t + ' Holdings - Common Stock' });
      fs.writeFileSync(path.join(sd, t + '.json'), JSON.stringify(snap(t, MAX_MCAP * 1.2, { asOf: new Date().toISOString() })));
    }
    fs.writeFileSync(path.join(base, 'wl.json'), JSON.stringify({ stocks }, null, 2));
    fs.writeFileSync(path.join(base, 'main.json'), JSON.stringify({ stocks: mainTickers.map((t) => ({ ticker: t })) }, null, 2));
    return base;
  }
  const reconcile = (base, extra = []) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'reconcile-smallcap.js'),
        '--watchlist', path.join(base, 'wl.json'), '--snapshots', path.join(base, 'snaps'),
        '--main-watchlist', path.join(base, 'main.json'), '--report', path.join(base, 'rep.json'), ...extra],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (e) { return { code: e.status, out: String(e.stdout) + String(e.stderr) }; }
  };
  await check('(h1) band leaver goes back to watchlist.json and the main pull no longer skips it', () => {
    const base = fixture(496, ['CBIO', 'MLAB'], ['X1', 'MLAB']);
    const r = reconcile(base);
    assert.strictEqual(r.code, 0, r.out);
    const sc = JSON.parse(fs.readFileSync(path.join(base, 'wl.json'), 'utf8'));
    const main = JSON.parse(fs.readFileSync(path.join(base, 'main.json'), 'utf8'));
    assert.strictEqual(sc.stocks.length, 496);
    const onSc = new Set(R.tickersOf(sc));
    const inMain = R.tickersOf(main);
    // MLAB was already in the main list: not duplicated. CBIO was not: appended once.
    assert.deepStrictEqual(inMain, ['X1', 'MLAB', 'CBIO']);
    const row = main.stocks[2];
    assert.strictEqual(row.added_via, 'smallcap-band-exit');
    assert.strictEqual(row.exchange_hint, 'US');
    assert.strictEqual(row.name, 'CBIO Holdings - Common Stock');
    for (const t of ['CBIO', 'MLAB']) {
      assert.strictEqual(ueberspringtSmallcapTicker({ aufSmallcapListe: onSc.has(t), hatSnapshot: false }), false, t + ' still skipped');
    }
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(base, 'rep.json'), 'utf8')).zurueckgegeben, ['CBIO']);
  });
  await check('(h4) hand-back skips a symbol the main list already holds under another ticker', () => {
    const base = fixture(496, ['CBIO', 'NVCT'], []);
    fs.writeFileSync(path.join(base, 'main.json'), JSON.stringify({ stocks: [{ ticker: 'CBIO.OLD', yahoo_symbol: 'cbio' }] }, null, 2));
    const r = reconcile(base);
    assert.strictEqual(r.code, 0, r.out);
    const main = JSON.parse(fs.readFileSync(path.join(base, 'main.json'), 'utf8'));
    assert.deepStrictEqual(R.tickersOf(main), ['CBIO.OLD', 'NVCT'], 'CBIO handed back although its yahoo_symbol is present');
  });
  await check('(h2) dry-run and a blocked run leave watchlist.json untouched', () => {
    for (const [n, extra] of [[496, ['--dry-run']], [471, []]]) {
      const base = fixture(n, ['CBIO'], ['X1']);
      const before = fs.readFileSync(path.join(base, 'main.json'), 'utf8');
      reconcile(base, extra);
      assert.strictEqual(fs.readFileSync(path.join(base, 'main.json'), 'utf8'), before, 'main changed for ' + n + ' ' + extra);
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(base, 'rep.json'), 'utf8')).wuerde_zurueckgeben, ['CBIO']);
    }
  });
  await check('(h3) the 02.12. case: 475 with 4 leavers is refused alone, passes after the refill', async () => {
    const base = fixture(471, ['CBIO', 'NVCT', 'MLAB', 'IBEX'], []);
    const blocked = reconcile(base);
    assert.strictEqual(blocked.code, 1, 'guard must still refuse 475 -> 471');
    assert.ok(/Collapse-Sperre \(unter-startschwelle-471\)/.test(blocked.out), blocked.out);
    const argv = process.argv; const log = console.log;
    process.argv = ['node', 'refill', '--watchlist', path.join(base, 'wl.json'), '--snapshots', path.join(base, 'snaps')];
    console.log = () => {};
    try { assert.strictEqual(await F.main({ fetchListing: async () => listing, quote, now: NOW }), 0); }
    finally { process.argv = argv; console.log = log; }
    const ok = reconcile(base);
    assert.strictEqual(ok.code, 0, ok.out);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(base, 'wl.json'), 'utf8')).stocks.length, 496);
  });

  await check('(w1) workflow runs the refill before the reconcile and commits watchlist.json too', () => {
    const wf = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'smallcap-pull.yml'), 'utf8');
    const step = wf.slice(wf.indexOf('- name: Small-Cap Reconciliation'), wf.indexOf('- name: Commit aufgeraeumte'));
    const refill = step.indexOf('node scripts/refill-smallcap.js');
    assert.ok(refill > 0 && refill < step.indexOf('node scripts/reconcile-smallcap.js'), 'refill missing or after the reconcile');
    assert.ok(!/refill-smallcap\.js[^\n]*--dry-run/.test(step), 'refill must write');
    assert.ok(/git add watchlist-smallcap\.json watchlist\.json/.test(wf), 'hand-back would not be committed');
  });

  console.log(fail ? '\nFAILS: ' + fail : '\nalle Checks ok');
  process.exit(fail ? 1 : 0);
})();

'use strict';
/** Guards the early starter of the daily pull: once per day, only inside the window, loud when it cannot tell. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { decide, main } = require('../scripts/start-daily-pull.js');

const run = (createdAt, extra = {}) => ({ databaseId: Date.parse(createdAt), createdAt, headBranch: 'main', status: 'completed', ...extra });
const OLD = [run('2026-12-23T08:45:28Z')];
const at = (s) => new Date(s);
const workflow = (name) => fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', name), 'utf8');

const cases = {
  'starts inside the window when the day has no run': () => {
    assert.equal(decide(at('2026-12-24T02:17:00Z'), OLD).start, true);
    assert.equal(decide(at('2026-12-24T05:15:00Z'), OLD).start, true);
    assert.equal(decide(at('2026-12-26T03:00:00Z'), OLD).start, true); // Saturday computes Friday
  },
  'does nothing outside the window': () => {
    assert.equal(decide(at('2026-12-24T02:16:00Z'), OLD).start, false);
    assert.equal(decide(at('2026-12-24T05:16:00Z'), OLD).start, false);
    assert.equal(decide(at('2026-12-23T19:47:00Z'), OLD).start, false); // punctual cron, evening before
  },
  'does nothing on Sunday and Monday': () => {
    assert.equal(decide(at('2026-12-27T03:00:00Z'), OLD).start, false);
    assert.equal(decide(at('2026-12-28T03:00:00Z'), OLD).start, false);
  },
  'does nothing when the day has a run, whatever its state': () => {
    for (const status of ['completed', 'in_progress', 'queued']) {
      assert.equal(decide(at('2026-12-24T03:30:00Z'), [run('2026-12-24T02:20:00Z', { status }), ...OLD]).start, false);
    }
  },
  'does nothing while the run of the day before is still going': () => {
    assert.equal(decide(at('2026-12-24T03:00:00Z'), [run('2026-12-23T23:50:00Z', { status: 'in_progress' })]).start, false);
  },
  'a run on another branch does not count': () => {
    assert.equal(decide(at('2026-12-24T03:00:00Z'), [run('2026-12-24T02:20:00Z', { headBranch: 'probe' }), ...OLD]).start, true);
  },
  'an empty or broken list is an error, never "no run yet"': () => {
    for (const bad of [[], null, {}, [{}], [run('2026-12-23T08:45:28Z'), { createdAt: 'x', headBranch: 'main' }]]) {
      assert.throws(() => decide(at('2026-12-24T03:00:00Z'), bad));
    }
  },
  'dispatches exactly once and waits for the new run': async () => {
    const calls = []; let lists = 0;
    const gh = (a) => {
      calls.push(a.join(' '));
      if (a[0] === 'workflow') return '';
      return JSON.stringify(++lists < 3 ? OLD : [run('2026-12-24T03:00:05Z'), ...OLD]);
    };
    assert.equal(await main({ gh, clock: () => at('2026-12-24T03:00:00Z'), sleep: async () => {}, log: () => {} }), true);
    assert.deepEqual(calls.filter((c) => c.startsWith('workflow')), ['workflow run daily-pull.yml --ref main']);
    assert.equal(lists, 3);
  },
  'no dispatch when there is nothing to do': async () => {
    const calls = [];
    const gh = (a) => { calls.push(a[0]); return JSON.stringify(OLD); };
    assert.equal(await main({ gh, clock: () => at('2026-12-24T01:00:00Z'), sleep: async () => {}, log: () => {} }), false);
    assert.deepEqual(calls, ['run']);
  },
  'fails loudly when gh fails or the new run never appears': async () => {
    const opts = { clock: () => at('2026-12-24T03:00:00Z'), sleep: async () => {}, log: () => {} };
    await assert.rejects(main({ ...opts, gh: () => { throw new Error('HTTP 502'); } }), /502/);
    await assert.rejects(main({ ...opts, gh: (a) => (a[0] === 'workflow' ? '' : JSON.stringify(OLD)) }), /no new run appeared/);
  },
  'workflow: rights, branch, serial starters; daily-pull keeps its own schedule': () => {
    const wf = workflow('daily-starter.yml');
    assert.match(wf, /\npermissions:\n {2}contents: read\n {2}actions: write\n/);
    assert.match(wf, /if: github\.ref == 'refs\/heads\/main'/);
    assert.match(wf, /\nconcurrency:\n {2}group: daily-starter\n {2}cancel-in-progress: false\n/);
    assert.match(wf, /run: node scripts\/start-daily-pull\.js/);
    assert.match(workflow('daily-pull.yml'), /schedule:\s+- cron: '17 2 \* \* 2-6'\s+workflow_dispatch:/);
  },
  'workflow: a delay of 3.5 to 10 hours always brings one starter into the window': () => {
    const crons = [...workflow('daily-starter.yml').matchAll(/- cron: '(\d+) (\d+) \* \* 1-5'/g)].map((m) => +m[2] * 60 + +m[1]);
    assert.ok(crons.length >= 5);
    for (let delay = 210; delay <= 600; delay += 5) {
      assert.ok(crons.some((c) => { const m = c + delay - 1440; return m >= 137 && m <= 315; }), `delay of ${delay} minutes reaches no starter`);
    }
  },
};

(async () => {
  let failed = 0;
  for (const [name, fn] of Object.entries(cases)) {
    try { await fn(); console.log('  ok   ' + name); } catch (e) { failed++; console.error('FAIL   ' + name + '\n       ' + e.message); }
  }
  console.log(`${Object.keys(cases).length - failed} ok, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

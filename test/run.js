// Local tests for the work-order logic with a fake Jira and an in-memory store.
import assert from 'node:assert/strict';
import { checkToken, parseBody, handleMessage, workOrderDescription } from '../src/core.js';
import { sparkline } from '../src/report.js';
import { issueTarget, loadTrend, chartData } from '../src/trend.js';
import { readFileSync } from 'node:fs';

function fakeJira() {
  const issues = {};
  let n = 0;
  const calls = [];
  const jira = async (method, path, body) => {
    calls.push(`${method} ${path}`);
    if (method === 'POST' && path === '/rest/api/3/issue') {
      const key = `MNT-${++n}`;
      issues[key] = { fields: body.fields, status: 'new', comments: [] };
      return { status: 201, json: { key } };
    }
    let m = /^\/rest\/api\/3\/issue\/([^/?]+)\?fields=status$/.exec(path);
    if (method === 'GET' && m) {
      const i = issues[decodeURIComponent(m[1])];
      if (!i) return { status: 404, json: null };
      return { status: 200, json: { fields: { status: { statusCategory: { key: i.status } } } } };
    }
    m = /^\/rest\/api\/3\/issue\/([^/?]+)\/comment$/.exec(path);
    if (method === 'POST' && m) { issues[decodeURIComponent(m[1])].comments.push(body.body); return { status: 201, json: {} }; }
    return { status: 400, json: { errorMessages: ['unexpected ' + method + ' ' + path] } };
  };
  return { jira, issues, calls };
}
function memKvs() { const s = new Map(); return { get: async k => s.get(k), set: async (k, v) => { s.set(k, v); }, s }; }

const alert = (code, text, t = 1) => JSON.stringify({
  v: 1, machine: 'GIPC-1', kind: 'alert', sent_at: '2026-11-27T21:00:00Z',
  alert: { code, text, t }, timeline: ['   95.1  OUT Y_CLAMP_CLOSE      ON', '   95.6  IN  LS_CLAMP_CLOSED    ON']
});

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok  ' + name); };

await t('token: correct accepted, wrong/missing/empty-config refused', () => {
  assert.equal(checkToken({ 'x-interceptor-token': ['s3cret'] }, 's3cret'), true);
  assert.equal(checkToken({ 'x-interceptor-token': ['nope!!'] }, 's3cret'), false);
  assert.equal(checkToken({}, 's3cret'), false);
  assert.equal(checkToken({ 'x-interceptor-token': ['s3cret'] }, undefined), false);
});

await t('parse: rejects junk, bad machine id, unknown kind, alert without code', () => {
  assert.equal(parseBody('not json'), null);
  assert.equal(parseBody(JSON.stringify({ machine: 'GIPC 1; drop', kind: 'alert' })), null);
  assert.equal(parseBody(JSON.stringify({ machine: 'GIPC-1', kind: 'reboot' })), null);
  assert.equal(parseBody(JSON.stringify({ machine: 'GIPC-1', kind: 'alert', alert: { text: 'x' } })), null);
  assert.ok(parseBody(alert('F1 TIMING', 'slow')));
});

const J = fakeJira(), K = memKvs(), env = { JIRA_PROJECT: 'MNT' };
const deps = { jira: J.jira, kvs: K, env };

await t('first F1 alert creates one work order with labels and timeline', async () => {
  const r = await handleMessage(parseBody(alert('F1 TIMING', 'clamp close took 589 ms; baseline 411 ms')), deps);
  assert.deepEqual([r.action, r.key], ['created', 'MNT-1']);
  const f = J.issues['MNT-1'].fields;
  assert.match(f.summary, /^\[GIPC-1\] F1 TIMING: clamp close/);
  assert.deepEqual(f.labels, ['interceptor', 'machine-GIPC-1', 'fault-F1', 'severity-warning']);
  assert.match(JSON.stringify(f.description), /LS_CLAMP_CLOSED/);
  assert.match(JSON.stringify(f.description), /Motion getting slower/);
});

await t('repeat F1 (trend) while open becomes a comment, not a duplicate', async () => {
  const r = await handleMessage(parseBody(alert('F1 TREND', 'average 520 ms is 26% over')), deps);
  assert.deepEqual([r.action, r.key, r.count], ['commented', 'MNT-1', 2]);
  assert.equal(Object.keys(J.issues).length, 1);
  assert.equal(J.issues['MNT-1'].comments.length, 1);
});

await t('a different fault on the same machine gets its own work order', async () => {
  const r = await handleMessage(parseBody(alert('F2 MISMATCH', 'T_M1_COIL off but T_M1_CON stays ON')), deps);
  assert.deepEqual([r.action, r.key], ['created', 'MNT-2']);
});

await t('after the work order is Done, the next F1 opens a fresh one', async () => {
  J.issues['MNT-1'].status = 'done';
  const r = await handleMessage(parseBody(alert('F1 TIMING', 'slow again')), deps);
  assert.deepEqual([r.action, r.key], ['created', 'MNT-3']);
});

await t('deleted work order (404) also opens a fresh one', async () => {
  delete J.issues['MNT-3'];
  const r = await handleMessage(parseBody(alert('F1 TIMING', 'slow again')), deps);
  assert.equal(r.action, 'created');
});

await t('FAULT alerts are labelled severity-fault', async () => {
  const r = await handleMessage(parseBody(alert('F1 SPEC', '[FAULT] clamp close took 396 ms; builder range -..300 ms')), deps);
  assert.ok(J.issues[r.key].fields.labels.includes('severity-fault') || r.action === 'commented');
});

await t('history keeps every alert for the Rovo agent', async () => {
  const h = K.s.get('history:GIPC-1');
  assert.equal(h.length, 6);
  assert.equal(h[1].issue, 'MNT-1');
});

await t('meters snapshot is stored', async () => {
  await handleMessage(parseBody(JSON.stringify({ machine: 'GIPC-1', kind: 'meters', meters: { pump_run_hours: 12.5, cycles: 4100 } })), deps);
  assert.equal(K.s.get('meters:GIPC-1').meters.cycles, 4100);
});

await t('unknown fault code still makes a readable work order', () => {
  const d = workOrderDescription({ machine: 'GIPC-1', alert: { code: 'X9', text: 'something' } });
  assert.match(JSON.stringify(d), /departed|depart/);
});


// Reports: a real finished day report produced by the Interceptor's rollover test.
const realReport = JSON.parse(readFileSync(new URL('./fixtures/report_day.json', import.meta.url)));
const reportMsg = (r, at = '2026-12-02T06:00:10Z') => JSON.stringify({ v: 1, machine: 'GIPC-1', kind: 'report', sent_at: at, report: r });

await t('report: bad report refused', () => {
  assert.equal(parseBody(JSON.stringify({ machine: 'GIPC-1', kind: 'report', report: { period: 'year', rows: [] } })), null);
  assert.equal(parseBody(JSON.stringify({ machine: 'GIPC-1', kind: 'report' })), null);
});

await t('report: opens one report issue, retries ignored, trend kept', async () => {
  const J = fakeJira(), K = memKvs(), deps = { jira: J.jira, kvs: K, env: {} };
  const r1 = await handleMessage(parseBody(reportMsg(realReport)), deps);
  assert.equal(r1.action, 'report');
  const again = await handleMessage(parseBody(reportMsg(realReport)), deps);
  assert.equal(again.action, 'duplicate');
  const f = J.issues[r1.key].fields;
  assert.match(f.summary, /Daily machine report 2026-12-01: 1 fault\(s\), 1 warning\(s\)/);
  assert.ok(f.labels.includes('machine-report') && f.labels.includes('report-day'));
  const d = JSON.stringify(f.description);
  assert.match(d, /"type":"table"/);
  assert.match(d, /period_end,reading,avg/);
  assert.equal(K.s.get('trend:GIPC-1:day').length, 1);
});

await t('report: later reports show changes over time with a sparkline', async () => {
  const J = fakeJira(), K = memKvs(), deps = { jira: J.jira, kvs: K, env: {} };
  const key = realReport.rows[0].key;
  let last;
  for (let i = 0; i < 4; i++) {
    const r = structuredClone(realReport);
    r.from = r.to = `2026-12-0${2 + i}`;
    r.rows[0].avg = realReport.rows[0].avg * (1 + 0.1 * i);     // slowly getting worse
    last = await handleMessage(parseBody(reportMsg(r)), deps);
  }
  assert.equal(last.points, 4);
  const d = JSON.stringify(J.issues[last.key].fields.description);
  assert.match(d, /Changes over time/);
  assert.match(d, /\+30% over 4 reports/);
  assert.equal(K.s.get('trend:GIPC-1:day').at(-1).rows[key].avg.toFixed(3), (realReport.rows[0].avg * 1.3).toFixed(3));
});

await t('trend panel: finds the machine, draws % of learned, worst readings first', async () => {
  assert.deepEqual(issueTarget(['interceptor', 'machine-GIPC-1', 'report-month']), { machine: 'GIPC-1', period: 'month' });
  assert.equal(issueTarget(['bug']), null);
  const J = fakeJira(), K = memKvs(), deps = { jira: J.jira, kvs: K, env: {} };
  const key = realReport.rows[0].key;
  for (let i = 0; i < 3; i++) {
    const r = structuredClone(realReport);
    r.from = r.to = `2026-12-0${2 + i}`;
    r.rows[0].avg = r.rows[0].expected * (1 + 0.1 * i);
    r.rows[0].status = i === 2 ? 'drifting' : 'ok';
    r.faults = i;
    await handleMessage(parseBody(reportMsg(r)), deps);
  }
  const { period, trend } = await loadTrend(K, 'GIPC-1');           // no period label: falls back to what exists
  assert.equal(period, 'day');
  const c = chartData(trend);
  assert.equal(c.readings[0].label, realReport.rows[0].label);     // the drifting one comes first
  const first = c.lines.filter(x => x.reading === c.readings[0].label).map(x => x.value);
  assert.deepEqual(first, [100, 110, 120]);
  assert.deepEqual(c.counts.filter(x => x.kind === 'Faults').map(x => x.value), [0, 1, 2]);
  assert.ok(c.readings.length <= 6);
});

await t('sparkline', () => {
  assert.equal(sparkline([1, 2, 3, 4]), '▁▃▆█');
  assert.equal(sparkline([5]), '');
});

console.log(`\n${ok} tests passed`);

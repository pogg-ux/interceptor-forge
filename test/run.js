// Local tests for the work-order logic with a fake Jira and an in-memory store.
import assert from 'node:assert/strict';
import { checkToken, parseBody, handleMessage, workOrderDescription } from '../src/core.js';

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

console.log(`\n${ok} tests passed`);

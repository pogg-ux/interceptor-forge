// Interceptor -> Jira work orders. Pure logic: Jira, storage and settings are
// passed in, so the same code runs in Forge and in the local tests.
//
// Rules:
//  - One open work order per machine + fault family (F1, F2, ...). A repeat
//    while it's open becomes a comment, not a new ticket (no duplicates).
//  - Once that work order is Done, the next alert opens a fresh one.
//  - Every alert is kept in a short per-machine history for the Rovo agent.
import { doc, p, strong, h, code, ul, panel } from './adf.js';
import { familyOf, faultInfo } from './faults.js';
import { handleReport, validReport } from './report.js';

const MAX_HISTORY = 50;
const MAX_TIMELINE_LINES = 40;

export function checkToken(headers, expected) {
  if (!expected) return false;                       // no token configured: refuse everything
  const raw = headers?.['x-interceptor-token'] ?? headers?.['X-Interceptor-Token'];
  const got = Array.isArray(raw) ? raw[0] : raw;
  if (typeof got !== 'string' || got.length !== expected.length) return false;
  let diff = 0;                                      // constant-time compare
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export function parseBody(body) {
  let m;
  try { m = JSON.parse(body || ''); } catch { return null; }
  if (!m || typeof m !== 'object' || typeof m.machine !== 'string' || !/^[A-Za-z0-9._-]{1,40}$/.test(m.machine)) return null;
  if (!['alert', 'meters', 'heartbeat', 'map', 'report'].includes(m.kind)) return null;
  if (m.kind === 'alert' && (!m.alert || typeof m.alert.code !== 'string' || typeof m.alert.text !== 'string')) return null;
  if (m.kind === 'report' && !validReport(m.report)) return null;
  return m;
}

function summaryFor(machine, alert) {
  const s = `[${machine}] ${alert.code}: ${alert.text}`;
  return s.length > 250 ? s.slice(0, 247) + '...' : s;
}

export function workOrderDescription(m) {
  const info = faultInfo(m.alert.code);
  const lines = (m.timeline || []).slice(-MAX_TIMELINE_LINES).join('\n');
  return doc(
    panel('warning', p(strong(info.title + '. '), info.meaning)),
    h(3, 'What the machine showed'),
    p(m.alert.text),
    p('Machine ', strong(m.machine), ` · seen ${m.sent_at || 'now'} · Interceptor time ${m.alert.t ?? '?'} s`),
    info.check.length ? [h(3, 'Check first'), ul(info.check)] : [],
    h(3, 'Timeline before the alert'),
    p('Every PLC input/output and hardwired relay change, in order, timestamped by the Interceptor (QNX ClockCycles):'),
    code(lines || '(no timeline sent)'),
    p('Raised automatically by the Interceptor, a read-only monitor: it never drives an output. ',
      'Repeats of this fault are added as comments; this stays the one open work order for this machine and fault until it is Done.')
  );
}

function repeatComment(m, count) {
  return doc(
    p(strong(`Seen again (${count} times so far). `), m.alert.text),
    p(`Interceptor time ${m.alert.t ?? '?'} s · ${m.sent_at || ''}`),
    (m.timeline || []).length ? code((m.timeline || []).slice(-15).join('\n')) : []
  );
}

async function isOpen(jira, key) {
  const r = await jira('GET', `/rest/api/3/issue/${encodeURIComponent(key)}?fields=status`);
  if (r.status === 404) return false;
  if (r.status >= 300) throw new Error(`Jira GET ${key}: ${r.status}`);
  return r.json?.fields?.status?.statusCategory?.key !== 'done';
}

export async function handleAlert(m, { jira, kvs, env }) {
  const family = familyOf(m.alert.code);
  const woKey = `wo:${m.machine}:${family}`;
  const now = m.sent_at || new Date().toISOString();
  const existing = await kvs.get(woKey);
  let result;

  if (existing?.key && await isOpen(jira, existing.key)) {
    const count = (existing.count || 1) + 1;
    const r = await jira('POST', `/rest/api/3/issue/${encodeURIComponent(existing.key)}/comment`, { body: repeatComment(m, count) });
    if (r.status >= 300) throw new Error(`Jira comment: ${r.status}`);
    await kvs.set(woKey, { ...existing, count, last: now });
    result = { action: 'commented', key: existing.key, count };
  } else {
    const fields = {
      project: { key: env.JIRA_PROJECT || 'MNT' },
      issuetype: { name: env.JIRA_ISSUE_TYPE || 'Task' },
      summary: summaryFor(m.machine, m.alert),
      description: workOrderDescription(m),
      labels: ['interceptor', `machine-${m.machine}`, `fault-${family}`,
               /^\[FAULT\]/.test(m.alert.text) ? 'severity-fault' : 'severity-warning']
    };
    const r = await jira('POST', '/rest/api/3/issue', { fields });
    if (r.status >= 300) throw new Error(`Jira create: ${r.status} ${JSON.stringify(r.json?.errors || r.json?.errorMessages || '')}`);
    await kvs.set(woKey, { key: r.json.key, family, created: now, last: now, count: 1 });
    result = { action: 'created', key: r.json.key, count: 1 };
  }

  const histKey = `history:${m.machine}`;
  const hist = (await kvs.get(histKey)) || [];
  hist.push({ at: now, code: m.alert.code, text: m.alert.text, issue: result.key });
  await kvs.set(histKey, hist.slice(-MAX_HISTORY));
  return result;
}

export async function handleMessage(m, deps) {
  const { kvs } = deps;
  const now = m.sent_at || new Date().toISOString();
  await kvs.set(`seen:${m.machine}`, { at: now, kind: m.kind });
  if (m.kind === 'alert') return handleAlert(m, deps);
  if (m.kind === 'meters') { await kvs.set(`meters:${m.machine}`, { at: now, meters: m.meters || {} }); return { action: 'meters' }; }
  if (m.kind === 'report') return handleReport(m, deps);
  if (m.kind === 'map') { await kvs.set(`map:${m.machine}`, { at: now, map: m.map || {} }); return { action: 'map' }; }
  return { action: 'heartbeat' };
}

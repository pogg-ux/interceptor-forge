// Forge entry points. Wires the real Jira API, the Key-Value Store and the
// app's environment variables into the pure logic in core.js.
import api, { assumeTrustedRoute } from '@forge/api';
import { kvs } from '@forge/kvs';
import { checkToken, parseBody, handleMessage } from './core.js';

async function jira(method, path, body) {
  // Paths are built in core.js from fixed strings + encodeURIComponent'd keys.
  const res = await api.asApp().requestJira(assumeTrustedRoute(path), {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty body */ }
  return { status: res.status, json };
}

// Web trigger: the Interceptor (through its uplink) posts machine events here.
// Header x-interceptor-token must match the INTERCEPTOR_TOKEN variable.
export async function intake(event) {
  if (!checkToken(event.headers, process.env.INTERCEPTOR_TOKEN)) return { outputKey: 'unauthorized' };
  const m = parseBody(event.body);
  if (!m) return { outputKey: 'bad-request' };
  try {
    const r = await handleMessage(m, { jira, kvs, env: process.env });
    console.log(`interceptor ${m.machine} ${m.kind}: ${JSON.stringify(r)}`);
    return { outputKey: 'accepted' };
  } catch (e) {
    console.error(`interceptor ${m.machine} ${m.kind} failed: ${e.message}`);
    return { outputKey: 'failed' };
  }
}

// Resolver for the "Machine trends" issue panel (UI Kit).
import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { issueTarget, loadTrend, chartData } from './trend.js';

const resolver = new Resolver();

resolver.define('getTrend', async ({ context }) => {
  const key = context?.extension?.issue?.key;
  if (!key) return { error: 'No issue in context.' };
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=labels`, { headers: { Accept: 'application/json' } });
  if (!res.ok) return { error: `Could not read the issue (${res.status}).` };
  const target = issueTarget((await res.json())?.fields?.labels);
  if (!target) return { error: 'Not an Interceptor issue (no machine-… label).' };
  const { period, trend } = await loadTrend(kvs, target.machine, target.period);
  return { machine: target.machine, period, reports: trend.length, ...chartData(trend) };
});

export const handler = resolver.getDefinitions();

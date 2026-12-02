// Trend data for the "Machine trends" issue panel. Pure logic (tested locally).
// Every reading is shown as % of what the machine learned at Teach, so slow
// drifts of different units fit one chart: 100% = normal for this machine.
const MAX_LINES = 6;

export function issueTarget(labels) {
  const machine = (labels || []).map(l => /^machine-(.+)$/.exec(l)).find(Boolean)?.[1];
  const period = (labels || []).map(l => /^report-(day|week|month)$/.exec(l)).find(Boolean)?.[1];
  return machine ? { machine, period } : null;
}

export async function loadTrend(kvs, machine, period) {
  for (const p of period ? [period] : ['month', 'week', 'day']) {
    const t = (await kvs.get(`trend:${machine}:${p}`)) || [];
    if (t.length) return { period: p, trend: t };
  }
  return { period: period || 'month', trend: [] };
}

const pct = (v, e) => (typeof v === 'number' && typeof e === 'number' && e ? +(v / e * 100).toFixed(1) : null);

export function chartData(trend) {
  const latest = trend[trend.length - 1];
  if (!latest) return { lines: [], counts: [], readings: [] };
  // Pick the readings worth drawing: out of range / drifting first, then the biggest change.
  const score = key => {
    const st = latest.rows[key]?.status;
    const s = trend.map(t => pct(t.rows[key]?.avg, t.rows[key]?.expected)).filter(v => v !== null);
    const change = s.length >= 2 ? Math.abs(s[s.length - 1] - s[0]) : 0;
    return (st === 'spec' ? 1000 : st === 'spec_peaks' ? 800 : st === 'drifting' ? 600 : 0) + change;
  };
  const keys = Object.keys(latest.rows).filter(k => pct(latest.rows[k].avg, latest.rows[k].expected) !== null)
    .sort((a, b) => score(b) - score(a)).slice(0, MAX_LINES);
  const lines = [];
  for (const t of trend)
    for (const k of keys) {
      const v = pct(t.rows[k]?.avg, t.rows[k]?.expected);
      if (v !== null) lines.push({ period: t.to, value: v, reading: latest.rows[k].label || k });
    }
  const counts = trend.flatMap(t => [
    { period: t.to, value: t.faults || 0, kind: 'Faults' },
    { period: t.to, value: t.warnings || 0, kind: 'Warnings' }]);
  const readings = keys.map(k => {
    const r = latest.rows[k];
    const first = trend.find(t => t.rows[k])?.rows[k];
    return { label: r.label || k, unit: r.unit || '', avg: r.avg, expected: r.expected, status: r.status,
             change: first && first.avg ? Math.round((r.avg - first.avg) / Math.abs(first.avg) * 100) : null };
  });
  return { lines, counts, readings };
}

// Interceptor machine reports -> Jira. The Interceptor (QNX) closes each day,
// week (if the owner chose it) and month (always), and the uplink sends the
// finished report here. We:
//  - keep a short trend history per machine and period (for charts and Rovo),
//  - open one "machine report" issue per finished period (retries are ignored),
//  - show each reading against what the machine learned and the builder's range,
//    with a sparkline of the last reports so changes over time are visible.
import { doc, p, strong, h, code, ul, panel, table } from './adf.js';

const MAX_TREND = 24;                      // 24 months / weeks / days kept per machine
const BARS = '▁▂▃▄▅▆▇█';
const PERIOD_NAME = { day: 'Daily', week: 'Weekly', month: 'Monthly' };
const STATUS = { ok: 'OK', drifting: 'Drifting from learned', spec: 'OUT OF RANGE', spec_peaks: 'Peaks out of range' };

export function validReport(r) {
  return r && typeof r === 'object' && ['day', 'week', 'month'].includes(r.period) &&
    /^\d{4}-\d{2}-\d{2}$/.test(r.from || '') && /^\d{4}-\d{2}-\d{2}$/.test(r.to || '') && Array.isArray(r.rows);
}

export function sparkline(values) {
  const v = values.filter(x => typeof x === 'number' && isFinite(x));
  if (v.length < 2) return '';
  const lo = Math.min(...v), hi = Math.max(...v);
  return v.map(x => BARS[hi === lo ? 3 : Math.round((x - lo) / (hi - lo) * 7)]).join('');
}

const num = (x, unit) => (typeof x === 'number' && isFinite(x) ? `${+x.toFixed(x >= 100 ? 0 : 2)}${unit ? ' ' + unit : ''}` : '-');
const range = (a, b, unit) => (a == null && b == null ? '-' : `${a == null ? '…' : num(a)} to ${b == null ? '…' : num(b)}${unit ? ' ' + unit : ''}`);

// The compact point kept for trends.
export function trendPoint(r) {
  const rows = {};
  for (const x of r.rows.slice(0, 60)) {
    rows[x.key] = { label: x.label, unit: x.unit, avg: x.avg, expected: x.expected, smin: x.spec_min ?? null, smax: x.spec_max ?? null, status: x.status };
  }
  return { from: r.from, to: r.to, faults: r.faults || 0, warnings: r.warnings || 0, usage: r.usage || {}, rows,
           selftest: r.selftest?.worst || '' };
}

export function reportDescription(machine, r, trend) {
  const series = key => trend.map(t => t.rows[key]?.avg);
  const flagged = r.rows.filter(x => x.status && x.status !== 'ok');
  const lines = [['Reading', 'Average', 'Learned (expected)', "Builder's range", 'Status', `Last ${trend.length} reports`]];
  for (const x of [...flagged, ...r.rows.filter(x => !x.status || x.status === 'ok')]) {
    lines.push([x.label || x.key, num(x.avg, x.unit), num(x.expected, x.unit), range(x.spec_min, x.spec_max, x.unit),
                STATUS[x.status] || x.status || '-', sparkline(series(x.key)) || '(first report)']);
  }
  // Changes over time: first vs latest average for every reading with history.
  const changes = [];
  for (const x of r.rows) {
    const s = series(x.key).filter(v => typeof v === 'number');
    if (s.length >= 2 && s[0]) {
      const pct = (s[s.length - 1] - s[0]) / Math.abs(s[0]) * 100;
      if (Math.abs(pct) >= 5) changes.push([Math.abs(pct), `${x.label || x.key}: ${num(s[0], x.unit)} → ${num(s[s.length - 1], x.unit)} (${pct > 0 ? '+' : ''}${pct.toFixed(0)}% over ${s.length} reports)`]);
    }
  }
  changes.sort((a, b) => b[0] - a[0]);
  const csv = ['period_end,reading,avg,expected,range_min,range_max,status'];
  for (const t of trend) for (const [k, v] of Object.entries(t.rows))
    csv.push([t.to, v.label || k, v.avg ?? '', v.expected ?? '', v.smin ?? '', v.smax ?? '', v.status || ''].join(','));
  const usage = Object.entries(r.usage || {}).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${num(v)}`);
  const alerts = (r.alerts || []).map(a => `${a.code} (${a.severity}) × ${a.count}`);
  return doc(
    panel(r.faults ? 'error' : r.warnings ? 'warning' : 'success',
      p(strong(`${r.faults || 0} fault(s), ${r.warnings || 0} warning(s)`),
        ` · ${r.rows_out_of_spec || 0} reading(s) out of the builder's range, ${r.rows_drifting || 0} drifting from what the machine learned.`)),
    p('Machine ', strong(machine), ` · ${r.from} to ${r.to} · ${r.days_with_data ?? '?'} day(s) with data`),
    p('Open the ', strong('Machine trends (Interceptor)'), ' panel on this issue for the charts.'),
    h(3, 'Readings: average vs expected'),
    table(lines),
    changes.length ? [h(3, 'Changes over time'), ul(changes.slice(0, 10).map(c => c[1]))] : [],
    alerts.length ? [h(3, 'Faults and warnings this period'), ul(alerts)] : [],
    r.selftest?.runs ? [h(3, 'Self-tests'), p(`${r.selftest.runs} run(s), worst result ${r.selftest.worst}`,
      r.selftest.failed ? ` (failed: ${r.selftest.failed})` : '', '. The Interceptor checks its own readings against the field I/O once a day.')] : [],
    usage.length ? [h(3, 'Usage this period'), ul(usage)] : [],
    h(3, 'Trend data'),
    p('Every reading for the last reports, for charts (Rovo, a spreadsheet, or a Jira dashboard):'),
    code(csv.join('\n'), 'csv'),
    p('Made automatically by the Interceptor, a read-only monitor running on QNX. ',
      '"Learned" values come from Teach Mode; ranges are set by the machine builder.')
  );
}

export async function handleReport(m, { jira, kvs, env }) {
  const r = m.report;
  const seenKey = `report:${m.machine}:${r.period}:${r.from}`;
  const seen = await kvs.get(seenKey);
  if (seen) return { action: 'duplicate', key: seen.key };

  const trendKey = `trend:${m.machine}:${r.period}`;
  const trend = ((await kvs.get(trendKey)) || []).filter(t => t.from !== r.from);
  trend.push(trendPoint(r));
  trend.sort((a, b) => (a.from < b.from ? -1 : 1));
  const kept = trend.slice(-MAX_TREND);
  await kvs.set(trendKey, kept);

  const fields = {
    project: { key: env.JIRA_PROJECT || 'MNT' },
    issuetype: { name: env.JIRA_ISSUE_TYPE || 'Task' },
    summary: `[${m.machine}] ${PERIOD_NAME[r.period]} machine report ${r.from}${r.to !== r.from ? ' to ' + r.to : ''}: ` +
             `${r.faults || 0} fault(s), ${r.warnings || 0} warning(s)`,
    description: reportDescription(m.machine, r, kept),
    labels: ['interceptor', `machine-${m.machine}`, 'machine-report', `report-${r.period}`]
  };
  const res = await jira('POST', '/rest/api/3/issue', { fields });
  if (res.status >= 300) throw new Error(`Jira create report: ${res.status} ${JSON.stringify(res.json?.errors || res.json?.errorMessages || '')}`);
  await kvs.set(seenKey, { key: res.json.key, at: m.sent_at || new Date().toISOString() });
  return { action: 'report', key: res.json.key, points: kept.length };
}

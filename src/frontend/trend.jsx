// "Machine trends" panel: how this machine has changed over its reports.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { LineChart, Text, Stack, Spinner, SectionMessage, DynamicTable, Lozenge } from '@forge/react';
import { invoke } from '@forge/bridge';

const PERIOD = { day: 'daily', week: 'weekly', month: 'monthly' };
const STATUS = { ok: ['OK', 'success'], drifting: ['Drifting', 'moved'], spec: ['Out of range', 'removed'], spec_peaks: ['Peaks out of range', 'removed'] };

function App() {
  const [d, setD] = useState(null);
  useEffect(() => { invoke('getTrend').then(setD).catch(e => setD({ error: String(e) })); }, []);
  if (!d) return <Spinner label="Loading machine trends" />;
  if (d.error) return <SectionMessage appearance="information"><Text>{d.error}</Text></SectionMessage>;
  if (d.reports < 2) return <SectionMessage appearance="information"><Text>Machine {d.machine}: the chart appears after two {PERIOD[d.period]} reports ({d.reports} so far).</Text></SectionMessage>;
  return (
    <Stack space="space.200">
      <LineChart data={d.lines} xAccessor="period" yAccessor="value" colorAccessor="reading" height={320}
        title={`Machine ${d.machine}: readings over ${d.reports} ${PERIOD[d.period]} reports`}
        subtitle="Average as % of what the machine learned at Teach (100% = normal)" />
      <LineChart data={d.counts} xAccessor="period" yAccessor="value" colorAccessor="kind" height={220}
        colorPalette={[{ key: 'Faults', value: '#DE350B' }, { key: 'Warnings', value: '#FF991F' }]}
        title="Faults and warnings per report" />
      <DynamicTable
        head={{ cells: [{ key: 'r', content: 'Reading' }, { key: 'a', content: 'Latest average' }, { key: 'e', content: 'Learned' },
                        { key: 'c', content: 'Change' }, { key: 's', content: 'Status' }] }}
        rows={d.readings.map((r, i) => ({ key: String(i), cells: [
          { key: 'r', content: r.label },
          { key: 'a', content: `${r.avg?.toFixed?.(2) ?? '-'} ${r.unit}` },
          { key: 'e', content: `${r.expected?.toFixed?.(2) ?? '-'} ${r.unit}` },
          { key: 'c', content: r.change === null ? '-' : `${r.change > 0 ? '+' : ''}${r.change}%` },
          { key: 's', content: <Lozenge appearance={(STATUS[r.status] || STATUS.ok)[1]}>{(STATUS[r.status] || STATUS.ok)[0]}</Lozenge> }] }))} />
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);

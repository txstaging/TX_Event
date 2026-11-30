'use client';

import { useState } from 'react';
import { useSearchParams } from '@/lib/router';
import { Button, Card, DataTable, EmptyState, Icon, Skeleton, StatCard, Tabs } from '@/components/ui';
import { Legend, LineChart } from '@/components/charts';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { useAsync } from '@/lib/hooks';
import { formatNumber } from '@/lib/format';
import { reportsApi } from './api';
import ExportDialog from './components/ExportDialog';
import NoAccess from './components/NoAccess';
import s from './RegistrationsReportPage.module.css';

const TABS = ['Overview', 'By pass', 'Funnel', 'Sources', 'Days', 'Table'].map((l) => ({ value: l, label: l }));
const CRUMBS = [{ label: 'Reports & Analytics', to: '/reports' }, { label: 'Registrations' }];

/** RP-02 Report — Registrations (+ 403 state for Gate staff via ?role=gate, + RP-03 export dialog). */
export default function RegistrationsReportPage() {
  const [params] = useSearchParams();
  const role = params.get('role') === 'gate' ? 'Gate staff' : 'Organizer owner';
  if (role === 'Gate staff') {
    return <><PageHeader title="Registrations report" breadcrumb={CRUMBS} /><NoAccess report="The Registrations report" /></>;
  }
  return <RegistrationsReport kind={params.get('kind') || 'registrations'} />;
}

function RegistrationsReport({ kind }) {
  const { event } = useSession();
  const { data, loading, error, reload } = useAsync(() => reportsApi.report(event.id, kind), [event.id, kind]);
  const [tab, setTab] = useState('Overview');
  const [exporting, setExporting] = useState(false);

  const title = data?.title ? `${data.title} report` : 'Registrations report';
  const crumbs = [CRUMBS[0], { label: data?.title || 'Registrations' }];
  const head = (actions) => <PageHeader title={title} breadcrumb={crumbs} subtitle={data?.period} actions={actions} />;
  if (error?.status === 403) return <>{head()}<NoAccess report={kind === 'registrations' ? 'The Registrations report' : 'This report'} /></>;
  if (error) return <>{head()}<EmptyState tone="error" icon="shield" title="Could not load the report" text={error.message} action={<Button onClick={reload}>Try again</Button>} /></>;
  if (loading || !data) {
    return <>{head()}<Skeleton height={36} width="50%" /><div className="grid-auto">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} height={146} radius={16} />)}</div><Skeleton height={380} radius={16} /></>;
  }

  return (
    <>
      {head(data.exportInfo.exportKind && <Button icon="dl" onClick={() => setExporting(true)}>Export</Button>)}
      <Tabs items={TABS} value={tab} onChange={setTab} />

      <div className={s.kpis}>
        {data.kpis.map((k) => <StatCard key={k.key} {...(({ key, ...rest }) => rest)(k)} />)}
      </div>

      <div className="grid-main-side">
        <Card title={kind === 'registrations' ? 'Completed registrations per day' : `${data.title} per day`} subtitle={kind === 'registrations' ? 'Line = completed · dashed = started' : 'Daily counts for the period'}>
          <Legend items={data.lines.map((l) => ({ name: l.name, color: l.color }))} />
          <LineChart labels={data.labels} height={244} series={data.lines} formatTooltip={(sr, v) => `${v} ${sr.name.toLowerCase()}`} />
        </Card>
        <Card title="Metric definitions" subtitle="Published with the report (§13.2)">
          <ul className={s.defs}>
            {data.definitions.map((d) => <li key={d}><Icon name="info" size={16} /><span>{d}</span></li>)}
          </ul>
        </Card>
      </div>

      {data.byPass && <Card title="By pass type" padded={false}>
        <DataTable rowKey="pass" caption="Registrations by pass type" rows={data.byPass} columns={[
          { key: 'pass', header: 'Pass', primary: true },
          { key: 'started', header: 'Started', render: (r) => formatNumber(r.started) },
          { key: 'completed', header: 'Completed', render: (r) => formatNumber(r.completed) },
          { key: 'conversion', header: 'Conversion', render: (r) => (
            <div className={s.conv}><span>{r.conversion}%</span><i style={{ '--v': `${r.conversion}%` }} /></div>
          ) },
          { key: 'paid', header: 'Paid', render: (r) => (r.paid == null ? '—' : formatNumber(r.paid)) },
        ]} />
      </Card>}

      <ExportDialog open={exporting} onClose={() => setExporting(false)} report={data.title} {...data.exportInfo} />
    </>
  );
}

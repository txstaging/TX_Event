'use client';

import { Link } from '@/lib/router';
import { Badge, Button, Card, DataTable, EmptyState, Icon, Skeleton, StatCard, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { useAsync } from '@/lib/hooks';
import { formatNumber } from '@/lib/format';
import { checkinApi } from './api';
import { decisions } from './mock';
import CheckinTabs from './components/CheckinTabs';
import s from './checkin.module.css';

const ZONE_TONE = { Live: 'success', Offline: 'error', 'Needs attention': 'warning', 'No devices': 'neutral' };

const csvCell = (v) => `"${String(v).replace(/"/g, '""')}"`;

/** CI-01 Check-in overview — Day 1 live. */
export default function OverviewPage() {
  const { event } = useSession();
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => checkinApi.overview(event.id), [event.id]);

  const exportCsv = () => {
    const rows = [['decision', 'count', 'last'], ...data.codes.map((c) => [decisions[c.key]?.label ?? c.key, c.count, c.last]), [], ['zone', 'admitted', 'devices', 'status'], ...data.zones.map((z) => [z.zone, z.admitted, z.devices, z.status])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv' }));
    a.download = 'check-in-overview.csv';
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success('Overview exported');
  };

  const header = (
    <PageHeader breadcrumb={[{ label: 'Audience & commerce' }, { label: 'Check-in' }]} title="Check-in"
      subtitle={data ? `${data.day || ''}Last updated ${data.updated}. Scanning happens in the staff scanner app; this console monitors and resolves.` : 'Scanning happens in the staff scanner app; this console monitors and resolves.'}
      actions={<Button icon="dl" onClick={exportCsv} disabled={!data}>Export</Button>} />
  );

  if (error?.status === 403) return <>{header}<EmptyState icon="shield" title="No access to check-in" text="Your role cannot view check-in for this event." /></>;
  if (error) return <>{header}<EmptyState tone="error" icon="shield" title="Could not load check-in" text={error.message} action={<Button onClick={reload}>Try again</Button>} /></>;
  if (loading || !data) return <>{header}<CheckinTabs /><Skeleton height={152} radius={16} /><Skeleton height={414} radius={16} /></>;

  return (
    <>
      {header}
      <CheckinTabs />
      <div className={s.kpis}>
        {data.kpis.map((k) => (
          <StatCard key={k.key} label={k.label} value={k.value} icon={k.icon} tint={k.tint}>
            <div className={s.kpiExtra}>{k.badge && <Badge tone={k.badge.tone}>{k.badge.text}</Badge>}<span>{k.hint}</span></div>
          </StatCard>
        ))}
      </div>

      <div className={s.two}>
        <Card title="Scans by decision code" subtitle="CK-002" padded={false}>
          <DataTable className={s.flat} rowKey="key" rows={data.codes} empty={<EmptyState icon="scan" title="No scans yet" text="Decision codes appear once devices start scanning." />} columns={[
            { key: 'decision', header: 'Decision', render: (r) => <Badge tone={decisions[r.key]?.tone}>{decisions[r.key]?.label ?? r.key}</Badge> },
            { key: 'count', header: 'Count', width: 120, render: (r) => <span className={s.num}>{formatNumber(r.count)}</span> },
            { key: 'last', header: 'Last', width: 140 },
          ]} />
        </Card>
        <Card title="By zone / session" subtitle="Assigned devices per zone (CK-001)" padded={false}>
          <DataTable className={s.flat} rowKey="zone" rows={data.zones} columns={[
            { key: 'zone', header: 'Zone / session', primary: true },
            { key: 'admitted', header: 'Admitted', width: 110, render: (r) => formatNumber(r.admitted) },
            { key: 'devices', header: 'Devices', width: 90 },
            { key: 'status', header: 'Status', width: 150, render: (r) => <Badge tone={ZONE_TONE[r.status]} dot>{r.status}</Badge> },
          ]} />
        </Card>
      </div>

      <Card title="Devices needing attention" subtitle="CK-005 · CK-006" action={<Link to="/check-in/devices">View all →</Link>} padded={false}>
        {!data.attention.length && <EmptyState icon="check" title="All devices healthy" text="No device is offline with queued scans or an expiring bundle." />}
        <ul className={s.attn}>
          {data.attention.map((a) => (
            <li key={a.id}>
              <Icon name={a.tone === 'info' ? 'info' : 'warn'} size={18} className={s[a.tone]} />
              <span className={s.txt}>{a.text}</span>
              <Button size="sm" to={a.to}>{a.action}</Button>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

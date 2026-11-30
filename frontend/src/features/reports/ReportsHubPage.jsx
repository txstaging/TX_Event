'use client';

import { Link } from '@/lib/router';
import { Badge, Button, Card, DataTable, EmptyState, Icon, Skeleton, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { useAsync } from '@/lib/hooks';
import { formatNumber } from '@/lib/format';
import { reportsApi } from './api';
import NoAccess from './components/NoAccess';
import s from './ReportsHubPage.module.css';

const STATUS_TONE = { Ready: 'success', Processing: 'info', Expired: 'neutral', Failed: 'error' };

/** RP-01 Reports hub. */
export default function ReportsHubPage() {
  const { event } = useSession();
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => reportsApi.hub(event.id), [event.id]);

  async function download(r) {
    try { await reportsApi.download(event.id, r.id); toast.success('Download started'); } catch (e) { toast.error(e.message || 'Download failed'); }
  }

  const header = (
    <PageHeader title="Reports & Analytics" breadcrumb={[{ label: 'Insights & admin' }, { label: 'Reports & Analytics' }]}
      subtitle={`Scoped to ${event?.name || 'this event'} and your role. Each report publishes its metric definitions and de-duplication rules (§13.2).`} />
  );
  if (error?.status === 403) return <>{header}<NoAccess report="Reports & Analytics" /></>;
  if (error) return <>{header}<EmptyState tone="error" icon="shield" title="Could not load reports" text={error.message} action={<Button onClick={reload}>Try again</Button>} /></>;
  if (loading || !data) return <>{header}<Skeleton height={380} radius={16} /><Skeleton height={240} radius={16} /></>;

  return (
    <>
      {header}
      <Card title="Reports" subtitle="Choose a report">
        <div className={s.tiles}>
          {data.tiles.map((t) => {
            const locked = t.available === false;
            const Tag = locked ? 'div' : Link;
            return (
              <Tag key={t.key} {...(locked ? { 'aria-disabled': true, style: { opacity: 0.6 } } : { to: t.to })} className={s.tile}>
                <span className={`${s.ico} ${s[t.tint]}`}><Icon name={t.icon} size={18} /></span>
                <b className={s.name}>{t.title}</b>
                <span className={s.text}>{t.text}</span>
                <span className={s.open}>{locked ? 'Finance role required' : 'Open →'}</span>
              </Tag>
            );
          })}
        </div>
      </Card>
      <Card title="Recent exports" subtitle="Scoped, masked, audited (OP-006)" padded={false}>
        <DataTable rowKey="id" caption="Recent exports" rows={data.exports} empty={<EmptyState icon="dl" title="No exports yet" text="Use Export on a report to create a masked, audited file." />} columns={[
          { key: 'name', header: 'Export', primary: true },
          { key: 'by', header: 'Requested by' },
          { key: 'rows', header: 'Rows', render: (r) => (r.rows == null ? '—' : formatNumber(r.rows)) },
          { key: 'masked', header: 'Masked fields', hideBelow: 'md' },
          { key: 'status', header: 'Status', render: (r) => <Badge tone={STATUS_TONE[r.status]} dot={r.status === 'Processing'}>{r.status}</Badge> },
          { key: 'expires', header: 'Expires', hideBelow: 'sm' },
          { key: 'download', header: '', render: (r) => r.downloadable && <Button size="sm" icon="dl" aria-label={`Download ${r.name}`} onClick={() => download(r)}>Download</Button> },
        ]} />
      </Card>
    </>
  );
}

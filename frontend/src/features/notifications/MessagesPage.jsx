'use client';

import { useMemo, useState } from 'react';
import { useNavigate } from '@/lib/router';
import { Badge, Banner, Button, Card, DataTable, EmptyState, Icon, Pagination, ProgressBar, SearchInput, Select, Tabs } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { useAsync } from '@/lib/hooks';
import { formatNumber } from '@/lib/format';
import { notificationsApi } from './api';
import { STATUS_TONE } from './mock';
import s from './notifications.module.css';

const PAGE_SIZE = 5;
const STATUS_API = { Sent: 'sent', Scheduled: 'scheduled', Sending: 'sending', Draft: 'draft', Cancelled: 'cancelled' };
const dateFrom = (v) => (v === 'today' ? new Date(new Date().setHours(0, 0, 0, 0)).toISOString() : v === '7d' ? new Date(Date.now() - 7 * 86400000).toISOString() : undefined);
const TABS = [{ value: 'announcement', label: 'Announcements' }, { value: 'automatic', label: 'Automatic messages' }, { value: 'issue', label: 'Delivery issues' }];

/** NT-01 Messages list. */
export default function MessagesPage() {
  const { event } = useSession();
  const navigate = useNavigate();
  const [tab, setTab] = useState('announcement');
  const [q, setQ] = useState('');
  const [channel, setChannel] = useState('');
  const [status, setStatus] = useState('');
  const [date, setDate] = useState('');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useAsync(
    () => notificationsApi.list(event.id, { channel: channel ? channel.toLowerCase() : undefined, status: STATUS_API[status], from: dateFrom(date) }),
    [event.id, channel, status, date],
  );

  const rows = useMemo(() => (data || []).filter((m) => (tab === 'issue' ? (m.needsAttention || m.kind === 'issue') : m.kind === tab)
    && (!q || m.title.toLowerCase().includes(q.toLowerCase()))
    && (!channel || m.channel.includes(channel)) && (!status || (status === 'Needs attention' ? (m.needsAttention || m.status === status) : m.status === status)))
    .map((m) => (tab === 'issue' && m.needsAttention ? { ...m, status: 'Needs attention', audience: `${m.failed} failed · ${m.queued} queued`, recipients: m.failed + m.queued } : m)), [data, tab, q, status]);
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const reset = (set) => (v) => { set(v); setPage(1); };

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Engagement & AI' }, { label: 'Notifications' }]} title="Notifications"
        subtitle="Targeted announcements by event, pass type and consented segment (OP-002). Ticket, meeting and agenda-change messages are sent automatically (OP-001)."
        actions={<Button variant="primary" icon="plus" to="/notifications/new">Compose message</Button>} />
      <Tabs items={TABS} value={tab} onChange={(v) => { setTab(v); setPage(1); setStatus(''); }} />
      <Card padded={false}>
        <div className={s.toolbar}>
          <SearchInput value={q} onChange={reset(setQ)} placeholder="Search messages…" />
          <Select aria-label="Channel" value={channel} onChange={(e) => reset(setChannel)(e.target.value)} options={[{ value: '', label: 'Channel: All' }, 'Push', 'Email']} />
          <Select aria-label="Status" value={status} onChange={(e) => reset(setStatus)(e.target.value)} options={[{ value: '', label: 'Status: All' }, 'Sent', 'Scheduled', 'Sending', 'Draft', 'Cancelled', 'Active', 'Needs attention']} />
          <Select aria-label="Date" value={date} onChange={(e) => reset(setDate)(e.target.value)} options={[{ value: '', label: 'Date: Any' }, { value: 'today', label: 'Today' }, { value: '7d', label: 'Last 7 days' }]} />
        </div>
        {error?.status === 403 ? <EmptyState icon="shield" title="No access to notifications" text="Your role cannot view messages for this event." />
          : error ? <EmptyState tone="error" icon="shield" title="Could not load messages" text={error.message} action={<Button onClick={reload}>Try again</Button>} /> : (
          <DataTable className={s.flat} loading={loading} rows={pageRows} rowKey="id" caption="Messages"
            onRowClick={(r) => navigate(`/notifications/${r.id}`)}
            empty={<EmptyState icon="bell" title="No messages found" text={q || channel || status || date ? 'Try another filter or compose a new message.' : 'Compose your first message to reach attendees.'} />}
            columns={[
              { key: 'title', header: 'Message', width: 240, primary: true, render: (r) => <span className={s.title}>{r.title}</span> },
              { key: 'channel', header: 'Channel', width: 130, hideBelow: 'sm' },
              { key: 'audience', header: 'Audience', width: 200, hideBelow: 'md' },
              { key: 'recipients', header: 'Recipients', width: 110, hideBelow: 'md', render: (r) => formatNumber(r.recipients ?? 0) },
              { key: 'status', header: 'Status', width: 120, render: (r) => <Badge tone={STATUS_TONE[r.status] || 'neutral'}>{r.status}</Badge> },
              { key: 'delivered', header: 'Delivered', width: 120, render: (r) => (r.delivered == null ? '—' : (
                <div className={s.rate}><span>{r.delivered}%</span><ProgressBar value={r.delivered} tone={r.delivered === 100 ? 'lime' : 'navy'} label="Delivered" /></div>)) },
              { key: 'when', header: 'Sent / scheduled', width: 140, hideBelow: 'sm' },
            ]} />
        )}
        <div className={s.pager}><Pagination page={page} pageSize={PAGE_SIZE} total={rows.length} onChange={setPage} /></div>
      </Card>
      <div className={s.alerts}>
        <Banner tone="info" icon="info" title="Only consented recipients are counted">Push and email announcements skip attendees without consent. Recipient counts are shown after consent and duplicate filters.</Banner>
        <Banner tone="warning" title="Failed deliveries retry automatically">Failed sends are queued and retried; messages that still fail appear under “Delivery issues”.</Banner>
      </div>
    </>
  );
}

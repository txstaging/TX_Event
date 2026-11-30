'use client';

import { useState } from 'react';
import { useNavigate } from '@/lib/router';
import { Badge, Button, Card, DataTable, EmptyState, Pagination, ProgressBar, Tabs } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { formatNumber } from '@/lib/format';
import { agendaApi } from './api';
import { toMin } from './mock';
import DeleteSessionDialog from './components/DeleteSessionDialog';
import RowMenu from './components/RowMenu';
import SessionFilters, { applyFilters, EMPTY_FILTERS, statusOf } from './components/SessionFilters';
import s from './SessionsPage.module.css';

const PAGE_SIZE = 10;
const STATUS_TONE = { Published: 'success', Draft: 'neutral', Overlap: 'error', Cancelled: 'warning' };

/** AG-03 Sessions list — same data as the grid, as a list. */
export default function SessionsPage() {
  const nav = useNavigate();
  const { data, loading, error, reload } = useAsync(() => agendaApi.overview(), []);
  const DAYS = data?.days || [];
  const dayOf = (v) => DAYS.find((d) => d.value === v);
  const [day, setDay] = useState('all');
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [toDelete, setToDelete] = useState(null);

  const rows = data ? applyFilters(data.sessions.filter((x) => day === 'all' || x.day === day), filters)
    .sort((a, b) => DAYS.findIndex((d) => d.value === a.day) - DAYS.findIndex((d) => d.value === b.day) || toMin(a.start) - toMin(b.start)) : [];
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const room = (id) => data?.rooms.find((r) => r.id === id);
  const accesses = data ? [...new Set(data.sessions.map((x) => x.access))] : [];

  const columns = [
    { key: 'title', header: 'Session', primary: true, render: (r) => <div className={s.title}><b>{r.title}</b>{r.conflicts.length > 0 && <small>Overlaps {r.conflicts[0].title.split(':')[0]}</small>}</div> },
    { key: 'when', header: 'Date · time', render: (r) => `${dayOf(r.day)?.date || r.day} · ${r.start}` },
    { key: 'room', header: 'Room · track', hideBelow: 'md', render: (r) => { const rm = room(r.roomId); return rm ? `${rm.name}${rm.track ? ` · ${rm.track}` : ''}` : '—'; } },
    { key: 'type', header: 'Type', hideBelow: 'md' },
    { key: 'speakers', header: 'Speakers', hideBelow: 'md' },
    { key: 'cap', header: 'Capacity', hideBelow: 'sm', render: (r) => (r.capLabel ? <Badge>{r.capLabel}</Badge> : r.capacity ? (
      <div className={s.cap}><span>{formatNumber(r.booked)} / {formatNumber(r.capacity)}</span><ProgressBar value={r.booked} max={r.capacity} tone="navy" label="Booked" /></div>) : '—') },
    { key: 'access', header: 'Access', hideBelow: 'md' },
    { key: 'status', header: 'Status', render: (r) => { const st = statusOf(r); return <Badge tone={STATUS_TONE[st]} dot={st !== 'Overlap'}>{st}</Badge>; } },
    { key: 'menu', header: '', width: 52, render: (r) => <RowMenu session={r} onDelete={setToDelete} /> },
  ];

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Event setup' }, { label: 'Agenda & Sessions', to: '/agenda' }, { label: 'Sessions' }]} title="Agenda"
        subtitle="Same data as the grid, as a sortable list with bulk actions."
        actions={<><Button to="/agenda">Grid view</Button><Button icon="dl">Import sessions</Button><Button variant="primary" icon="plus" to="/agenda/sessions/new">Create session</Button></>} />
      <Tabs items={[{ value: 'all', label: 'All days' }, ...DAYS.map((d) => ({ value: d.value, label: d.label }))]} value={day} onChange={(d) => { setDay(d); setPage(1); }} />
      <Card padded={false}>
        <div className={s.toolbar}>
          <SessionFilters value={filters} onChange={(f) => { setFilters(f); setPage(1); }} tracks={data?.tracks} types={data?.types} accesses={accesses} fields={['track', 'access', 'status']} />
        </div>
        {error ? (error.status === 403 ? <EmptyState icon="shield" title="No access" text="Your role cannot view the agenda." /> : <EmptyState tone="error" icon="shield" title="Could not load sessions" text={error.message} action={<Button onClick={reload}>Try again</Button>} />) : (
          <DataTable className={s.flat} columns={columns} rows={pageRows} rowKey="id" loading={loading || !data} onRowClick={(r) => nav(`/agenda/sessions/${r.id}`)}
            empty={data && data.sessions.length === 0 ? <EmptyState icon="cal" title="No sessions yet" text="Create the first session of the agenda." action={<Button variant="primary" icon="plus" to="/agenda/sessions/new">Create session</Button>} /> : <EmptyState title="No sessions match" text="Try another day or clear the filters." />} />
        )}
        <div className={s.pager}><Pagination page={page} pageSize={PAGE_SIZE} total={rows.length} onChange={setPage} /></div>
      </Card>
      <DeleteSessionDialog session={toDelete} onClose={() => setToDelete(null)} onDeleted={reload} />
    </>
  );
}

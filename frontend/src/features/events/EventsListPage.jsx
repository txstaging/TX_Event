'use client';

import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from '@/lib/router';
import { Button, DataTable, EmptyState, EventStatusBadge, Icon, Pagination, ProgressBar, SearchInput, Select, Tabs, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { formatNumber } from '@/lib/format';
import { errorText } from '@/lib/formErrors';
import { eventsApi } from './api';
import { CITIES, STATUSES } from './constants';
import s from './EventsListPage.module.css';

const PAGE_SIZE = 6;
const DATE_FILTERS = [{ value: '', label: 'Dates: Any' }, { value: 'upcoming', label: 'Dates: Upcoming' }, { value: 'past', label: 'Dates: Past' }];

function RowMenu({ event }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const navigate = useNavigate();
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, [open]);
  return (
    <div className={s.menuWrap} ref={ref} onClick={(e) => e.stopPropagation()}>
      <button className={s.dots} aria-label={`Actions for ${event.name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Icon name="dots" size={18} /></button>
      {open && (
        <div className={s.menu} role="menu">
          <button role="menuitem" onClick={() => navigate(`/events/${event.id}`)}>View details</button>
          <button role="menuitem" onClick={() => navigate(`/events/${event.id}/edit`)}>Edit event</button>
        </div>
      )}
    </div>
  );
}

/** EV-01 Events list (+ empty state). */
export default function EventsListPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const forceEmpty = params.has('empty');
  const [tab, setTab] = useState('All');
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [city, setCity] = useState('');
  const [dates, setDates] = useState('');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  useEffect(() => { const t = setTimeout(() => setDebouncedQ(q), 300); return () => clearTimeout(t); }, [q]);
  const { data, loading, error, reload } = useAsync(
    () => (forceEmpty ? Promise.resolve({ items: [], meta: { total: 0 }, statusCounts: null }) : eventsApi.list({ page, pageSize: PAGE_SIZE, q: debouncedQ, status: tab, city, dates })),
    [forceEmpty, page, debouncedQ, tab, city, dates]);
  const rows = data?.items || [];
  const total = data?.meta?.total ?? rows.length;
  const counts = data?.statusCounts || {};
  const filtering = tab !== 'All' || q || city || dates;
  useEffect(() => setPage(1), [tab, debouncedQ, city, dates]);
  const reset = () => { setTab('All'); setQ(''); setCity(''); setDates(''); };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const out = []; let pg = 1; let res;
      do {
        res = await eventsApi.list({ page: pg, pageSize: 100, q: debouncedQ, status: tab, city, dates });
        out.push(...res.items); pg += 1;
      } while (res.meta && pg <= res.meta.totalPages);
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = [['Event', 'Status', 'Start', 'End', 'City', 'Venue', 'Registrations', 'Capacity'], ...out.map((e) => [e.name, e.status, e.startDate, e.endDate, e.city, e.venueName, e.registered ?? '', e.capacity ?? ''])].map((r) => r.map(esc).join(',')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = 'events.csv'; a.click(); URL.revokeObjectURL(a.href);
      toast.success(`Exported ${out.length} events`);
    } catch (e) { toast.error(errorText(e, 'Could not export events')); } finally { setExporting(false); }
  };

  const columns = [
    { key: 'name', header: 'Event', primary: true, render: (e) => (
      <div className={s.ev}><span className={s.tile}>{e.initials}</span><span className={s.evText}><b>{e.name}</b><small>{e.kind}</small></span></div>
    ) },
    { key: 'dates', header: 'Dates', render: (e) => <span className={s.nowrap}>{e.dates}</span> },
    { key: 'venue', header: 'Venue', hideBelow: 'md', render: (e) => <span className={s.venue}><Icon name="pin" size={14} />{e.venue}</span> },
    { key: 'languages', header: 'Content', hideBelow: 'md', render: (e) => e.languages },
    { key: 'status', header: 'Status', render: (e) => <EventStatusBadge status={e.status} /> },
    { key: 'reg', header: 'Registrations', hideBelow: 'sm', render: (e) => (e.registered == null ? '—' : (
      <div className={s.reg}><span>{formatNumber(e.registered)} / {formatNumber(e.capacity)}</span><ProgressBar value={e.registered} max={e.capacity} label="Registrations" /></div>
    )) },
    { key: 'menu', header: <span className="sr-only">Actions</span>, align: 'right', width: 56, render: (e) => <RowMenu event={e} /> },
  ];

  const headerActions = (
    <>
      <Button icon="dl" to="/import">Import</Button>
      <Button variant="primary" icon="plus" to="/events/new">Create event</Button>
    </>
  );

  if (error) return <EmptyState tone={error.status === 403 ? undefined : 'error'} icon="shield" title={error.status === 403 ? 'No access to events' : 'Could not load events'} text={errorText(error)} action={error.status === 403 ? null : <Button onClick={reload}>Try again</Button>} />;

  if (!loading && total === 0 && !filtering) {
    return (
      <>
        <PageHeader breadcrumb={[{ label: 'Event setup / Events' }]} title="Events" subtitle="All events in Transformix Events" actions={headerActions} />
        <div className={s.emptyCard}>
          <EmptyState icon="cal" title="No events yet" text="Create your first event to set up venues, passes and the agenda. New events are saved as Draft." action={<Button variant="primary" icon="plus" to="/events/new">Create event</Button>} />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Event setup / Events' }]} title="Events" subtitle="All events in Transformix Events" actions={headerActions} />
      <div className={s.tabs}>
        <Tabs value={tab} onChange={setTab} items={['All', ...STATUSES].map((v) => ({ value: v, label: v, count: counts[v] }))} />
      </div>
      <section className={s.panel}>
        <div className={s.toolbar}>
          <SearchInput className={s.search} value={q} onChange={setQ} placeholder="Search events by name or city…" aria-label="Search events" />
          <Select aria-label="Status" className={s.sel} value={tab} onChange={(e) => setTab(e.target.value)} options={['All', ...STATUSES].map((v) => ({ value: v, label: `Status: ${v}` }))} />
          <Select aria-label="City" className={s.sel} value={city} onChange={(e) => setCity(e.target.value)} options={[{ value: '', label: 'City: All' }, ...CITIES.map((c) => ({ value: c, label: `City: ${c}` }))]} />
          <Select aria-label="Dates" className={s.sel} value={dates} onChange={(e) => setDates(e.target.value)} options={DATE_FILTERS} />
          <Button className={s.export} loading={exporting} onClick={exportCsv}>Export</Button>
        </div>
        <DataTable className={s.table} columns={columns} rows={rows} loading={loading} onRowClick={(e) => navigate(`/events/${e.id}`)} caption="Events"
          empty={<EmptyState icon="search" title="No events match your filters" text="Try a different search term or clear the filters." action={filtering ? <Button onClick={reset}>Clear filters</Button> : null} />} />
        <Pagination page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} />
      </section>
    </>
  );
}

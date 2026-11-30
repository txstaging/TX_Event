'use client';

import { useEffect, useState } from 'react';
import { Link } from '@/lib/router';
import { Badge, Button, DataTable, EmptyState, EventStatusBadge, Pagination, SearchInput, Select, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { errorText } from '@/lib/formErrors';
import { platformApi } from './api';
import PlatformTabs from './components/PlatformTabs';
import { DeleteEventDialog, HideEventDialog } from './components/EventDialogs';
import s from './platform.module.css';

const VIS_TONE = { Visible: 'success', Hidden: 'neutral', 'Not published': 'neutral' };
const PAGE = 5;
const opts = (label, list) => [{ value: '', label: `${label}: All` }, ...list.map((v) => (typeof v === 'string' ? { value: v, label: `${label}: ${v}` } : { value: v.value, label: `${label}: ${v.label}` }))];

/** PA-02 All events (platform admin) + dialogs PA-02a Hide / PA-02b Delete. */
export default function AllEventsPage() {
  const toast = useToast();
  const [f, setF] = useState({ q: '', org: '', status: '', vis: '' });
  const [dq, setDq] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => setDq(f.q), 300); return () => clearTimeout(t); }, [f.q]);
  const { data, loading, error, reload } = useAsync(() => platformApi.events({ q: dq, organizationId: f.org, status: f.status, visibility: f.vis, page, pageSize: PAGE }), [dq, f.org, f.status, f.vis, page]);
  const { data: orgs } = useAsync(() => platformApi.organizations(), []);
  const [hiding, setHiding] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => { setF((x) => ({ ...x, [k]: v })); setPage(1); };

  const view = data?.items || [];

  const run = async (fn, done) => { setBusy(true); try { await fn(); await reload(); done(); } catch (e) { toast.error(errorText(e, 'Couldn’t save changes')); } finally { setBusy(false); } };
  const hide = (reason) => run(() => platformApi.setVisibility(hiding.id, 'Hidden'), () => { toast.success(`“${hiding.name}” hidden`); setHiding(null); });
  const show = (e) => run(() => platformApi.setVisibility(e.id, 'Visible'), () => toast.success(`“${e.name}” is visible again`));
  const remove = () => run(() => platformApi.remove(deleting.id), () => { toast.success('Event deleted'); setDeleting(null); });

  const columns = [
    { key: 'name', header: 'Event', primary: true },
    { key: 'org', header: 'Organization', hideBelow: 'md' },
    { key: 'dates', header: 'Dates', hideBelow: 'sm' },
    { key: 'status', header: 'Status', render: (e) => <EventStatusBadge status={e.status} /> },
    { key: 'visibility', header: 'On the platform', render: (e) => <Badge tone={VIS_TONE[e.visibility]} dot>{e.visibility}</Badge> },
    { key: 'actions', header: '', render: (e) => (
      <span className={s.actions}>
        <Link to={`/events/${e.id}/edit`}>Edit</Link><i>·</i>
        {e.visibility === 'Hidden'
          ? <button type="button" onClick={() => show(e)}>Show</button>
          : <button type="button" onClick={() => setHiding(e)}>Hide</button>}<i>·</i>
        <button type="button" onClick={() => setDeleting(e)}>Delete</button>
      </span>
    ) },
  ];

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Platform' }, { label: 'All events' }]} title="All events"
        subtitle="Every event on the platform. Organizations publish on their own — you can hide, edit or delete any event.">
        <PlatformTabs active="events" counts={{ organizations: orgs?.total, events: data?.total }} />
      </PageHeader>

      <div className={s.card}>
        <div className={s.filters}>
          <SearchInput className={s.search} value={f.q} onChange={set('q')} placeholder="Search events or organizations…" aria-label="Search events or organizations" />
          <Select className={s.select} aria-label="Organization" value={f.org} onChange={(e) => set('org')(e.target.value)} options={opts('Organization', (orgs?.items || []).map((o) => ({ value: o.id, label: o.name })))} />
          <Select className={s.select} aria-label="Status" value={f.status} onChange={(e) => set('status')(e.target.value)} options={opts('Status', ['Draft', 'Published', 'Open', 'Closed', 'Archived'])} />
          <Select className={s.select} aria-label="Visibility" value={f.vis} onChange={(e) => set('vis')(e.target.value)} options={opts('Visibility', ['Visible', 'Hidden', 'Not published'])} />
        </div>
        {error ? <EmptyState tone={error.status === 403 ? undefined : 'error'} icon="shield" title={error.status === 403 ? 'No access' : 'Could not load events'} text={error.status === 403 ? 'Only platform administrators can see all events.' : errorText(error)} action={error.status === 403 ? null : <Button onClick={reload}>Try again</Button>} /> : (
          <DataTable className={s.table} columns={columns} rows={view} loading={loading} empty={<EmptyState icon="search" title="No events match" />} caption="All events" />
        )}
        <div className={s.foot}><Pagination page={page} pageSize={PAGE} total={data?.total ?? 0} onChange={setPage} /></div>
      </div>

      <HideEventDialog event={hiding} onClose={() => setHiding(null)} onConfirm={hide} loading={busy} />
      <DeleteEventDialog event={deleting} onClose={() => setDeleting(null)} onConfirm={remove} loading={busy} />
    </>
  );
}

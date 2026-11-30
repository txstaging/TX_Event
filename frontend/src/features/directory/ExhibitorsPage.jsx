'use client';

import { useEffect, useState } from 'react';
import { useNavigate } from '@/lib/router';
import { Avatar, Badge, Banner, Button, Card, ConfirmDialog, DataTable, EmptyState, EventStatusBadge, Pagination, SearchInput, Select, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { directoryApi, PARTNER_KINDS } from './api';
import DirectoryTabs from './components/DirectoryTabs';
import RowMenu from './components/RowMenu';
import s from './Directory.module.css';

const PAGE_SIZE = 10;

/** EX-01 Exhibitors & sponsors list. */
export default function ExhibitorsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => { const t = setTimeout(() => setSearch(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const { data, loading, error, reload } = useAsync(
    () => directoryApi.partners({ page, pageSize: PAGE_SIZE, q: search, kind: type, category, status }), [page, search, type, category, status]);
  const facets = useAsync(() => directoryApi.facets(), []);
  const set = (fn) => (v) => { fn(v); setPage(1); };
  const filtered = !!(search || type || category || status);

  if (error) {
    return error.status === 403
      ? <EmptyState icon="shield" title="No access" text="Your role cannot view partners." />
      : <EmptyState tone="error" icon="shield" title="Could not load partners" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  }

  const remove = async () => {
    setBusy(true); setFail('');
    try {
      await directoryApi.deletePartner(target.id);
      toast.success(`${target.name} deleted`);
      setTarget(null); reload(); facets.reload();
    } catch (err) { setFail(err.status === 403 ? 'You do not have permission to delete partners.' : err.message); } finally { setBusy(false); }
  };

  const columns = [
    { key: 'name', header: 'Company', width: 230, primary: true, render: (r) => <span className={s.name}><Avatar name={r.name} size={32} />{r.name}</span> },
    { key: 'type', header: 'Type', width: 150 },
    { key: 'category', header: 'Category / tier', width: 150, hideBelow: 'md' },
    { key: 'booth', header: 'Booth', width: 100, render: (r) => (r.booth === 'Booth TBD' ? <Badge tone="warning">TBD</Badge> : r.booth) },
    { key: 'contacts', header: 'Contacts', width: 100, hideBelow: 'md' },
    { key: 'content', header: 'Content', width: 140, render: (r) => (r.content === 'EN · AR' ? r.content : <Badge tone="warning" dot>{r.content}</Badge>) },
    { key: 'status', header: 'Status', width: 190, render: (r) => <EventStatusBadge status={r.status} /> },
    { key: 'actions', header: '', width: 50, align: 'right', render: (r) => (
      <RowMenu label={r.name} items={[{ label: 'Edit', onClick: () => navigate(`/exhibitors/${r.id}`) }, { label: 'Delete', danger: true, onClick: () => { setFail(''); setTarget(r); } }]} />
    ) },
  ];
  const noData = !loading && !filtered && data?.total === 0;

  return (
    <div className={s.page}>
      <PageHeader title="Speakers & Exhibitors" breadcrumb={[{ label: 'Event setup' }, { label: 'Speakers & Exhibitors' }]}
        subtitle="Company profiles, categories, booths and assigned contacts (EV-003, EX-001)."
        actions={<><Button to="/import">Import</Button><Button variant="primary" icon="plus" to="/exhibitors/new">Add partner</Button></>} />
      <DirectoryTabs speakerCount={facets.data?.speakers} partnerCount={facets.data?.partners} />
      <Card padded={false} className={s.card}>
        <div className={s.toolbar}>
          <SearchInput className={s.search} value={q} onChange={set(setQ)} placeholder="Search companies…" aria-label="Search companies" />
          <Select className={s.filter} aria-label="Type" value={type} onChange={(e) => set(setType)(e.target.value)} options={[{ value: '', label: 'Type: All' }, ...PARTNER_KINDS]} />
          <Select className={s.filter} aria-label="Category" value={category} onChange={(e) => set(setCategory)(e.target.value)} options={[{ value: '', label: 'Category: All' }, ...(facets.data?.categories || [])]} />
          <Select className={s.filter} aria-label="Status" value={status} onChange={(e) => set(setStatus)(e.target.value)} options={[{ value: '', label: 'Status: All' }, { value: 'published', label: 'Published' }, { value: 'draft', label: 'Draft' }]} />
          <span className={s.spacer} />
        </div>
        <DataTable columns={columns} rows={data?.items || []} rowKey="id" loading={loading && !data} onRowClick={(r) => navigate(`/exhibitors/${r.id}`)}
          empty={noData
            ? <EmptyState icon="users" title="No partners yet" text="Add your first sponsor or exhibitor, or import a CSV." action={<Button variant="primary" icon="plus" to="/exhibitors/new">Add partner</Button>} />
            : <EmptyState icon="search" title="No companies match" text="Try a different search or clear the filters." />} />
        <div className={s.foot}><Pagination page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onChange={setPage} /></div>
      </Card>
      <ConfirmDialog open={!!target} onClose={() => setTarget(null)} tone="danger" title={`Delete “${target?.name}”?`} confirmLabel="Delete partner" loading={busy} onConfirm={remove}>
        {fail && <Banner tone="error" title="Could not delete">{fail}</Banner>}
        This removes the company profile and its contact assignments from this event. This can’t be undone.
      </ConfirmDialog>
    </div>
  );
}

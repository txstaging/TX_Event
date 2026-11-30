'use client';

import { useEffect, useMemo, useState } from 'react';
import { Avatar, Badge, Button, ConfirmDialog, DataTable, EmptyState, Pagination, SearchInput, Select, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { errorText } from '@/lib/formErrors';
import { platformApi } from './api';
import PlatformTabs from './components/PlatformTabs';
import CreateOrganizerDialog from './components/CreateOrganizerDialog';
import s from './platform.module.css';

const ACCOUNT_TONE = { Active: 'success', 'Not signed in yet': 'warning', 'Organization disabled': 'error', Disabled: 'error' };
const PAGE = 5;

/** PA-01 Organizations (platform admin). */
export default function OrganizationsPage() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  useEffect(() => { const t = setTimeout(() => setDq(q), 300); return () => clearTimeout(t); }, [q]);
  const { data, loading, error, reload } = useAsync(() => platformApi.organizations({ q: dq }), [dq]);
  const { data: allOrgs } = useAsync(() => platformApi.organizations(), []);
  const { data: events } = useAsync(() => platformApi.events({ pageSize: 1 }), []);
  const [toggling, setToggling] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);

  const rows = useMemo(() => (data?.items || []).filter((o) => !status || o.account === status), [data, status]);

  const toggle = async () => {
    const next = toggling.status === 'disabled' ? 'active' : 'disabled';
    setBusy(true);
    try { await platformApi.setOrgStatus(toggling.id, next); toast.success(next === 'disabled' ? `${toggling.name} disabled` : `${toggling.name} enabled`); setToggling(null); reload(); }
    catch (e) { toast.error(errorText(e)); setToggling(null); } finally { setBusy(false); }
  };
  const view = rows.slice((page - 1) * PAGE, page * PAGE);

  const columns = [
    { key: 'name', header: 'Organization', primary: true, render: (o) => <span className={s.org}><Avatar name={o.name} size={32} />{o.name}</span> },
    { key: 'owner', header: 'Organizer owner' },
    { key: 'events', header: 'Events', hideBelow: 'sm' },
    { key: 'team', header: 'Team', hideBelow: 'sm' },
    { key: 'account', header: 'Owner account', render: (o) => <Badge tone={ACCOUNT_TONE[o.account] || 'neutral'} dot>{o.account}</Badge> },
    { key: 'created', header: 'Created', hideBelow: 'md' },
    { key: 'more', header: '', width: 110, render: (o) => <Button variant="ghost" size="sm" aria-label={`${o.status === 'disabled' ? 'Enable' : 'Disable'} ${o.name}`} onClick={() => setToggling(o)}>{o.status === 'disabled' ? 'Enable' : 'Disable'}</Button> },
  ];

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Platform' }, { label: 'Organizations' }]} title="Organizations"
        subtitle="Each organization manages only its own events. You create the Organizer owner’s account; the owner creates accounts for their team."
        actions={<Button variant="primary" icon="plus" onClick={() => setCreating(true)}>Create organizer account</Button>}>
        <PlatformTabs active="organizations" counts={{ organizations: allOrgs?.total, events: events?.total }} />
      </PageHeader>

      <div className={s.card}>
        <div className={s.filters}>
          <SearchInput className={s.search} value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search organizations…" aria-label="Search organizations" />
          <Select className={s.select} aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}
            options={[{ value: '', label: 'Status: All' }, { value: 'Active', label: 'Status: Active' }, { value: 'Not signed in yet', label: 'Status: Not signed in yet' }, { value: 'Organization disabled', label: 'Status: Disabled' }]} />
        </div>
        {error ? <EmptyState tone={error.status === 403 ? undefined : 'error'} icon="shield" title={error.status === 403 ? 'No access' : 'Could not load organizations'} text={error.status === 403 ? 'Only platform administrators can manage organizations.' : errorText(error)} action={error.status === 403 ? null : <Button onClick={reload}>Try again</Button>} /> : (
          <DataTable className={s.table} columns={columns} rows={view} loading={loading} empty={<EmptyState icon="search" title="No organizations match" />} caption="Organizations" />
        )}
        <div className={s.foot}><Pagination page={page} pageSize={PAGE} total={rows.length} onChange={setPage} /></div>
      </div>

      <ConfirmDialog open={!!toggling} onClose={() => setToggling(null)} onConfirm={toggle} loading={busy} tone={toggling?.status === 'disabled' ? 'primary' : 'danger'}
        confirmLabel={toggling?.status === 'disabled' ? 'Enable' : 'Disable'} title={`${toggling?.status === 'disabled' ? 'Enable' : 'Disable'} ${toggling?.name}?`}>
        {toggling?.status === 'disabled' ? 'Everyone in this organization can sign in again.' : 'Everyone in this organization is signed out and cannot sign in until you enable it again.'}
      </ConfirmDialog>
      <CreateOrganizerDialog open={creating} onClose={() => setCreating(false)}
        onCreated={(org, email) => { reload(); toast.success(`Invite sent to ${email}`); }} />
    </>
  );
}

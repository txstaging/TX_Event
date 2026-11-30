'use client';

import { useState } from 'react';
import { Avatar, Badge, Banner, Button, Card, ConfirmDialog, DataTable, EmptyState, Icon, PageNumbers, SearchInput, Select, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync, useDisclosure } from '@/lib/hooks';
import { errorText } from '@/lib/formErrors';
import { adminApi } from './api';
import { ROLES } from './mock';
import AdminTabs from './components/AdminTabs';
import CreateAccountDialog from './components/CreateAccountDialog';
import ChangeRoleDialog from './components/ChangeRoleDialog';
import RowMenu from './components/RowMenu';
import s from './TeamPage.module.css';

const PAGE_SIZE = 5;

/** US-01 Team members (+ DLG US-02 Create account, US-02b Grant Supervisor). */
export default function TeamPage() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [page, setPage] = useState(1);
  const [hint, setHint] = useState(true);
  const [grantFor, setGrantFor] = useState(null);
  const [roleFor, setRoleFor] = useState(null);
  const [removeFor, setRemoveFor] = useState(null);
  const [busy, setBusy] = useState(false);
  const create = useDisclosure();
  const { data, loading, error, reload } = useAsync(() => adminApi.team({ q, role, page, pageSize: PAGE_SIZE }), [q, role, page]);

  const act = async (fn, done, close) => {
    setBusy(true);
    try { await fn(); toast.success(done); close(); reload(); } catch (e) { toast.error(errorText(e)); close(); } finally { setBusy(false); }
  };
  const grant = () => act(() => adminApi.grantSupervisor(grantFor), `${grantFor.name} now has the Supervisor permission`, () => setGrantFor(null));
  const remove = () => act(() => adminApi.removeMember(removeFor), `${removeFor.name} was removed from this event`, () => setRemoveFor(null));

  const columns = [
    { key: 'name', header: 'Member', width: 230, primary: true, render: (r) => <span className={s.member}><Avatar name={r.name} size={32} /><b>{r.name}</b></span> },
    { key: 'role', header: 'Role on this event', width: 190 },
    { key: 'extra', header: 'Extra permissions', width: 290, render: (r) => (r.extra.text ? r.extra.text : r.extra.none ? <span className={s.muted}>—</span> : (r.extra.list || [r.extra]).map((b) => <Badge key={b.label} tone={b.tone} dot>{b.label}</Badge>)) },
    { key: 'other', header: 'Other events', width: 120, hideBelow: 'md' },
    { key: 'last', header: 'Last active', width: 120, hideBelow: 'sm' },
    { key: 'menu', header: '', width: 50, render: (r) => (r.orgWide || r.isSelf ? null : (
      <RowMenu label={`Actions for ${r.name}`} items={[
        ...(r.permissions?.includes('supervisor') ? [] : [{ label: 'Grant Supervisor', onClick: () => setGrantFor(r) }]),
        { label: 'Change role', onClick: () => setRoleFor(r) },
        { label: 'Remove from event', danger: true, onClick: () => setRemoveFor(r) },
      ]} />
    )) },
  ];

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Insights & admin' }, { label: 'Roles & Audit' }]} title="Roles & Audit"
        subtitle="Roles are per event. One person can hold several roles across events (PL-003, §3.2). Every change is audited."
        actions={<Button variant="primary" icon="plus" onClick={create.onOpen}>Create account</Button>} />
      <AdminTabs teamCount={data?.total} />

      {error ? (
        error.status === 403
          ? <EmptyState icon="shield" title="No access to the team" text="Your role on this event does not include team management." />
          : <EmptyState tone="error" icon="x-circle" title="Couldn’t load the team" text={errorText(error)} action={<Button onClick={reload}>Try again</Button>} />
      ) : (
        <Card padded={false}>
          <div className={s.toolbar}>
            <SearchInput className={s.search} value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search name or email…" aria-label="Search team" />
            <Select aria-label="Role" className={s.filter} value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }}
              options={[{ value: '', label: 'Role: All' }, ...ROLES.map((r) => ({ value: r, label: `Role: ${r}` }))]} />
            <Select aria-label="Event" className={s.filter} defaultValue="this" disabled options={[{ value: 'this', label: 'Event: This event' }]} />
          </div>
          <DataTable className={s.flat} columns={columns} rows={data?.rows} loading={loading} rowKey="id" caption="Team members"
            empty={<EmptyState icon="users" title="No members found" text="Try another name or role." />} />
          <PageNumbers page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onChange={setPage} />
        </Card>
      )}

      {hint && (
        <Banner tone="info" icon="info" className={s.hint} title="Extra permissions"
          action={<button type="button" className={s.dismiss} aria-label="Dismiss" onClick={() => setHint(false)}><Icon name="x" size={16} /></button>}>
          Only you create accounts and grant Create events, Emergency Publishing, Supervisor and Finance access. Each change is logged.
        </Banner>
      )}

      <CreateAccountDialog open={create.open} onClose={create.onClose} onCreated={reload} />
      <ChangeRoleDialog member={roleFor} onClose={() => setRoleFor(null)} onChanged={reload} />
      <ConfirmDialog open={!!removeFor} onClose={() => setRemoveFor(null)} onConfirm={remove} loading={busy} tone="danger" confirmLabel="Remove" title={`Remove ${removeFor?.name} from this event?`}>
        They lose their role on this event right away. Their account and other events are not affected. The change is logged.
      </ConfirmDialog>
      <ConfirmDialog open={!!grantFor} onClose={() => setGrantFor(null)} onConfirm={grant} loading={busy} confirmLabel="Grant permission"
        title={`Give ${grantFor?.name} the Supervisor permission?`}>
        They can change ticket quotas, follow payment issues and let people in after some gate denials, with a reason. Every action is logged.
      </ConfirmDialog>
    </>
  );
}

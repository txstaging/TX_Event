'use client';

import { useEffect, useState } from 'react';
import { useNavigate } from '@/lib/router';
import { Avatar, Button, DataTable, EmptyState, Icon, SearchInput, Select, Skeleton, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { isForbidden } from '@/lib/txAdapt';
import { attendeesApi } from './api';
import { Pager, SectionTabs, StatusBadge } from './components/parts';
import s from './pages.module.css';

const PAGE_SIZE = 10;
const CRUMBS = [{ label: 'Audience & commerce' }, { label: 'Registration & Attendees' }];
const opt = (prefix, all, values) => [{ value: all, label: `${prefix}: ${all}` }, ...values.map((v) => ({ value: v, label: `${prefix}: ${v}` }))];
const TICKETS = opt('Ticket status', 'All', ['Active', 'Checked in', 'Pending', 'Refunded', 'Revoked', 'Expired']);
const CONSENTS = opt('Consent', 'Any', ['Mkt', 'Net', 'AI', 'Leads']);

/** AT-01 Attendees list (+ loading skeleton frame). */
export default function AttendeesPage() {
  const nav = useNavigate();
  const toast = useToast();
  const [f, setF] = useState({ q: '', pass: 'All', ticket: 'All', consent: 'Any', page: 1 });
  const [qInput, setQInput] = useState('');
  const set = (patch) => setF((p) => ({ ...p, page: 1, ...patch }));
  useEffect(() => { const t = setTimeout(() => setF((p) => (p.q === qInput ? p : { ...p, q: qInput, page: 1 })), 300); return () => clearTimeout(t); }, [qInput]);
  const { data, loading, error, reload } = useAsync(() => attendeesApi.list({ ...f, pageSize: PAGE_SIZE }), [f.q, f.pass, f.ticket, f.consent, f.page]);
  const { data: passOpts } = useAsync(() => attendeesApi.passOptions().catch(() => []), []);
  const PASSES = [{ value: 'All', label: 'Pass: All' }, ...(passOpts || []).map((p) => ({ value: p.value, label: `Pass: ${p.label}` }))];

  const doExport = async () => {
    try { await attendeesApi.export(f); toast.success('Export queued · scoped, masked and audited (OP-006)'); }
    catch (e) { toast.error(isForbidden(e) ? 'You do not have permission to export attendees' : e.message); }
  };
  const exportBtn = <Button onClick={doExport}>Export…</Button>;

  if (error && isForbidden(error)) return <EmptyState icon="shield" title="No access to attendees" text="Your role does not include attendee data. Ask an organizer owner for access." />;
  if (error) return <EmptyState tone="error" icon="shield" title="Could not load attendees" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  if (!data) {
    return (
      <div className={s.page}>
        <PageHeader breadcrumb={CRUMBS} title="Registration & Attendees" subtitle="Loading attendees…" actions={exportBtn} />
        <div className={s.loadCard} aria-busy="true">
          <div className={s.loadInner}>
            <Skeleton width={48} height={48} radius={24} />
            <Skeleton width={180} height={14} radius={7} />
            <Skeleton width={240} height={12} radius={6} />
            <Skeleton width={120} height={36} radius={8} />
          </div>
        </div>
      </div>
    );
  }

  const { rows, total } = data;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total === 0 ? 0 : (f.page - 1) * PAGE_SIZE + 1;
  const to = Math.min(total, f.page * PAGE_SIZE);
  const open = (r) => nav(`/attendees/${r.id}`);

  const columns = [
    { key: 'name', header: 'Attendee', render: (r) => <span className={s.person}><Avatar name={r.name} size={36} /><b>{r.name}</b></span> },
    { key: 'email', header: 'Email', hideBelow: 'md', render: (r) => <span className={s.mail}>{r.email}</span> },
    { key: 'pass', header: 'Pass' },
    { key: 'ticket', header: 'Ticket', render: (r) => <StatusBadge status={r.ticket} /> },
    { key: 'checkedIn', header: 'Checked in', hideBelow: 'sm' },
    { key: 'consents', header: 'Consents', hideBelow: 'sm', render: (r) => (r.consents.length ? r.consents.join(' · ') : '–') },
    { key: 'registered', header: 'Registered', hideBelow: 'md' },
    { key: 'more', header: '', align: 'right', width: 56, render: (r) => <button className={s.rowBtn} aria-label={`Open ${r.name}`} onClick={(e) => { e.stopPropagation(); open(r); }}><Icon name="dots" size={16} /></button> },
  ];

  return (
    <div className={s.page}>
      <PageHeader breadcrumb={CRUMBS} title="Registration & Attendees" actions={exportBtn}
        subtitle="People registered for Future Founders Summit 2026. Personal data shown per your role; exports are scoped, masked and audited (OP-006).">
        <SectionTabs active="attendees" />
      </PageHeader>

      <section className={s.listCard}>
        <div className={s.toolbar}>
          <SearchInput className={s.search} value={qInput} onChange={setQInput} placeholder="Search by name, email or ticket ID…" aria-label="Search attendees" />
          <Select className={s.filter} aria-label="Pass" value={f.pass} onChange={(e) => set({ pass: e.target.value })} options={PASSES} />
          <Select className={s.filter} aria-label="Ticket status" value={f.ticket} onChange={(e) => set({ ticket: e.target.value })} options={TICKETS} />
          <Select className={s.filter} aria-label="Consent" value={f.consent} onChange={(e) => set({ consent: e.target.value })} options={CONSENTS} />
          <Button className={s.exportBtn} onClick={doExport}>Export</Button>
        </div>
        <DataTable className={cn(s.flat, loading && s.dim)} columns={columns} rows={rows} onRowClick={open} caption="Attendees"
          empty={<EmptyState icon="users" title="No attendees match" text="Try a different search or clear the filters." action={<Button onClick={() => { setQInput(''); set({ q: '', pass: 'All', ticket: 'All', consent: 'Any' }); }}>Clear filters</Button>} />} />
        <div className={s.foot}>
          <span className={s.info}>Showing {from}–{to} of {formatNumber(total)}</span>
          <Pager page={f.page} pages={pages} onChange={(page) => setF((p) => ({ ...p, page }))} />
        </div>
      </section>
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { useNavigate } from '@/lib/router';
import { Button, DataTable, EmptyState, Icon, SearchInput, Select } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { cn } from '@/lib/cn';
import { isForbidden } from '@/lib/txAdapt';
import { formsApi } from './api';
import { Pager, SectionTabs, StatusBadge } from './components/parts';
import s from './pages.module.css';

const CRUMBS = [{ label: 'Registration & Attendees', to: '/attendees' }, { label: 'Registration forms' }];
const STATUSES = ['All', 'Published', 'Draft', 'Archived'].map((v) => ({ value: v, label: `Status: ${v}` }));

/** RG-01 Registration forms. */
export default function FormsPage() {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('All');
  const [term, setTerm] = useState('');
  useEffect(() => { const t = setTimeout(() => setTerm(q), 300); return () => clearTimeout(t); }, [q]);
  const { data, loading, error, reload } = useAsync(() => formsApi.list({ q: term, status: status === 'All' ? undefined : status }), [term, status]);

  if (error && isForbidden(error)) return <EmptyState icon="shield" title="No access to registration forms" text="Your role does not include registration forms." />;
  if (error) return <EmptyState tone="error" icon="shield" title="Could not load forms" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;

  const rows = data || [];
  const open = (r) => nav(`/registration/forms/${r.id}`);
  const columns = [
    { key: 'name', header: 'Form', primary: true },
    { key: 'passes', header: 'Used by passes', hideBelow: 'md' },
    { key: 'fields', header: 'Fields' },
    { key: 'consents', header: 'Consents', hideBelow: 'sm' },
    { key: 'submissions', header: 'Submissions' },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'edited', header: 'Edited', hideBelow: 'md' },
    { key: 'more', header: '', align: 'right', width: 56, render: (r) => <button className={s.rowBtn} aria-label={`Open ${r.name}`} onClick={(e) => { e.stopPropagation(); open(r); }}><Icon name="dots" size={16} /></button> },
  ];

  return (
    <div className={s.page}>
      <PageHeader breadcrumb={CRUMBS} title="Registration & Attendees" subtitle="One or more forms per event define required fields, validation, consents and data purpose (RG-004)."
        actions={<Button variant="primary" icon="plus" to="/registration/forms/form-new">Create form</Button>}>
        <SectionTabs active="forms" />
      </PageHeader>

      <section className={s.listCard}>
        <div className={s.toolbar}>
          <SearchInput className={s.search} value={q} onChange={setQ} placeholder="Search forms…" aria-label="Search forms" />
          <Select className={s.filter} aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} options={STATUSES} />
        </div>
        <DataTable className={cn(s.flat, loading && s.dim)} columns={columns} rows={rows} loading={loading && !data} onRowClick={open} caption="Registration forms"
          empty={<EmptyState icon="file" title="No forms found" text="Try a different search or status." />} />
        <div className={s.foot}>
          <span className={s.info}>Showing {rows.length ? 1 : 0}–{rows.length} of {rows.length}</span>
          <Pager page={1} pages={1} onChange={() => {}} />
        </div>
      </section>
    </div>
  );
}

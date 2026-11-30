'use client';

import { useEffect, useState } from 'react';
import { useNavigate } from '@/lib/router';
import { Button, Card, DataTable, EmptyState, Icon, ProgressBar, SearchInput, Select } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { formatMoney, formatNumber } from '@/lib/format';
import { isForbidden } from '@/lib/txAdapt';
import { PASS_STATUS_OPTIONS, commerceApi } from './api';
import { COMMERCE_CRUMB, CommerceTabs, PassStatusBadge } from './components/shared';
import EntitlementMatrix from './components/EntitlementMatrix';
import s from './commerce.module.css';

/** TK-01 Pass types + entitlement matrix. */
export default function PassTypesPage() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [status, setStatus] = useState('');
  useEffect(() => { const t = setTimeout(() => setTerm(q), 300); return () => clearTimeout(t); }, [q]);
  const { data, loading, error, reload } = useAsync(() => commerceApi.passTypes({ q: term, status }), [term, status]);
  const rows = data || [];

  const columns = [
    { key: 'name', header: 'Pass type', primary: true, width: 170 },
    { key: 'price', header: 'Price', width: 130, render: (r) => (typeof r.price === 'number' ? (r.price === 0 ? 'Free' : formatMoney(r.price, r.currency)) : r.price) },
    { key: 'sold', header: 'Sold / quota', width: 170, render: (r) => (
      <div className={s.sold}><span>{formatNumber(r.sold)} / {r.quota == null ? 'No limit' : formatNumber(r.quota)}</span>{r.quota ? <ProgressBar value={r.sold} max={r.quota} label={`${r.name} sold`} /> : null}</div>
    ) },
    { key: 'days', header: 'Days', width: 110, hideBelow: 'md' },
    { key: 'zones', header: 'Zones', width: 200, hideBelow: 'md' },
    { key: 'benefits', header: 'Benefits', width: 170, hideBelow: 'md' },
    { key: 'status', header: 'Status', width: 110, render: (r) => <PassStatusBadge status={r.status} /> },
    { key: 'more', header: '', width: 50, render: (r) => <button type="button" className={s.more} aria-label={`Edit ${r.name}`} onClick={(e) => { e.stopPropagation(); navigate(`/passes/${r.id}`); }}><Icon name="more" size={18} /></button> },
  ];

  return (
    <div className={s.page}>
      <PageHeader breadcrumb={COMMERCE_CRUMB} title="Tickets & Orders"
        subtitle="Pass types define what each ticket can access. Rights are checked on the server for booking, meetings, entry and APIs (TK-003)."
        actions={<Button variant="primary" icon="plus" to="/passes/new">New pass type</Button>} />
      <CommerceTabs active="/passes" />
      {error && isForbidden(error) ? <EmptyState icon="shield" title="No access to pass types" text="Your role does not include ticket and pass data." /> : error ? <EmptyState tone="error" icon="shield" title="Could not load pass types" text={error.message} action={<Button onClick={reload}>Try again</Button>} /> : (
        <Card padded={false} className={s.card}>
          <div className={s.toolbar}>
            <SearchInput className={s.search} value={q} onChange={setQ} placeholder="Search pass types…" aria-label="Search pass types" />
            <Select className={s.filter} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter"
              options={[{ value: '', label: 'Status: All' }, ...PASS_STATUS_OPTIONS.map((o) => ({ value: o.label, label: `Status: ${o.label}` }))]} />
          </div>
          <DataTable className={s.flat} columns={columns} rows={rows} loading={loading && !data} onRowClick={(r) => navigate(`/passes/${r.id}`)} caption="Pass types"
            empty={<EmptyState title="No pass types match" text="Try a different search or status." />} />
        </Card>
      )}
      <EntitlementMatrix />
    </div>
  );
}

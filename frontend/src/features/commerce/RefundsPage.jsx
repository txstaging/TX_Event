'use client';

import { useEffect, useState } from 'react';
import { Banner, Button, Card, DataTable, EmptyState, Icon, Pagination, SearchInput, Select } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { formatMoney } from '@/lib/format';
import { isForbidden } from '@/lib/txAdapt';
import { cn } from '@/lib/cn';
import { REFUND_STATUS_LABELS, commerceApi } from './api';
import { COMMERCE_CRUMB, CommerceTabs, RefundBadge } from './components/shared';
import { ApproveStepDialog } from './components/RefundDialogs';
import s from './commerce.module.css';
import r from './RefundsPage.module.css';

const CHIPS = [
  { value: 'Awaiting approval', countKey: 'awaiting' },
  { value: 'Gateway pending', countKey: 'gateway' },
  { value: 'Refunded', countKey: 'refunded' },
  { value: 'Rejected', countKey: 'rejected' },
];

const PAGE_SIZE = 10;

/** TK-07 Refund requests — configured approval steps. */
export default function RefundsPage() {
  const [chip, setChip] = useState('');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [status, setStatus] = useState('');
  const [days, setDays] = useState('');
  const [page, setPage] = useState(1);
  const [active, setActive] = useState(null);
  useEffect(() => { const t = setTimeout(() => { setTerm(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  const effective = chip || status;
  const { data, loading, error, reload } = useAsync(() => commerceApi.refunds({ q: term, status: effective, days, page, pageSize: PAGE_SIZE }), [term, effective, days, page]);
  const rows = data?.rows || [];

  const columns = [
    { key: 'code', header: 'Request', width: 110, primary: true },
    { key: 'orderId', header: 'Order', width: 100, render: (x) => `#${x.orderNumber}` },
    { key: 'buyer', header: 'Buyer', width: 190 },
    { key: 'amount', header: 'Amount', width: 110, render: (x) => formatMoney(x.amount) },
    { key: 'by', header: 'Requested by', width: 160, hideBelow: 'md' },
    { key: 'step', header: 'Current step', width: 200, hideBelow: 'md' },
    { key: 'status', header: 'Status', width: 190, render: (x) => <RefundBadge status={x.status} /> },
    { key: 'more', header: '', width: 50, render: (x) => <button type="button" className={s.more} aria-label={`Review ${x.code}`} onClick={(e) => { e.stopPropagation(); setActive(x); }}><Icon name="more" size={18} /></button> },
  ];

  return (
    <div className={s.page}>
      <PageHeader breadcrumb={[...COMMERCE_CRUMB, { label: 'Refund requests' }]} title="Tickets & Orders"
        subtitle="Finance requests a refund, the Owner approves it, then the payment gateway refunds. Approved refunds cancel the ticket." />
      <CommerceTabs active="/refunds" />
      {error && isForbidden(error) ? <EmptyState icon="shield" title="No access to refund requests" text="Refund data is limited to finance and owner roles." /> : error ? <EmptyState tone="error" icon="shield" title="Could not load refund requests" text={error.message} action={<Button onClick={reload}>Try again</Button>} /> : (
        <>
          <div className={r.chips} role="group" aria-label="Filter by status">
            {CHIPS.map((c) => {
              const n = c.countKey ? data?.counts[c.countKey] : null;
              return (
                <button key={c.value} type="button" aria-pressed={chip === c.value} className={cn(r.chip, chip === c.value && r.on)} onClick={() => { setChip(chip === c.value ? '' : c.value); setStatus(''); setPage(1); }}>
                  {c.value}{n != null && <b>{n}</b>}
                </button>
              );
            })}
          </div>
          <Card padded={false} className={s.card}>
            <div className={s.toolbar}>
              <SearchInput className={s.search} value={q} onChange={setQ} placeholder="Search order # or buyer…" aria-label="Search refund requests" />
              <Select className={s.filter} value={chip || status} onChange={(e) => { setChip(''); setStatus(e.target.value); setPage(1); }} aria-label="Status filter"
                options={[{ value: '', label: 'Status: All' }, ...REFUND_STATUS_LABELS.map((v) => ({ value: v, label: `Status: ${v}` }))]} />
              <Select className={s.filter} value={days} onChange={(e) => { setDays(e.target.value); setPage(1); }} aria-label="Requested date filter"
                options={[{ value: '', label: 'Requested: Any' }, { value: '7', label: 'Requested: Last 7 days' }, { value: '30', label: 'Requested: Last 30 days' }]} />
            </div>
            <DataTable className={s.flat} columns={columns} rows={rows} loading={loading && !data} onRowClick={setActive} caption="Refund requests"
              empty={<EmptyState title="No refund requests" text="Nothing matches the current filters." />} />
            <div className={s.footer}><Pagination page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onChange={setPage} /></div>
          </Card>
          <Banner tone="info" title="Configured approval steps">Owner approval, then the payment gateway. Each step is recorded in the audit log, and a rejected request leaves the ticket active.</Banner>
        </>
      )}
      <ApproveStepDialog open={!!active} onClose={() => setActive(null)} refund={active} onDone={reload} />
    </div>
  );
}

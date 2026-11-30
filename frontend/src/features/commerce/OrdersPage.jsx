'use client';

import { useEffect, useState } from 'react';
import { Link, useNavigate } from '@/lib/router';
import { Button, Card, DataTable, EmptyState, Icon, Pagination, SearchInput, Select, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { formatMoney } from '@/lib/format';
import { isForbidden } from '@/lib/txAdapt';
import { ORDER_STATUS_LABELS, commerceApi } from './api';
import { COMMERCE_CRUMB, CommerceTabs, PaymentBadge } from './components/shared';
import s from './commerce.module.css';

const PAGE_SIZE = 10;

/** TK-04 Orders list. */
export default function OrdersPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [payment, setPayment] = useState('');
  const [pass, setPass] = useState('');
  const [days, setDays] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => { setTerm(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  const { data, loading, error, reload } = useAsync(
    () => commerceApi.orders({ q: term, payment, passTypeId: pass, days, page, pageSize: PAGE_SIZE }),
    [term, payment, pass, days, page],
  );
  const { data: passes } = useAsync(() => commerceApi.passTypes().catch(() => []), []);

  const doExport = async () => {
    try { await commerceApi.exportOrders(); toast.success('Export queued · you will be notified when it is ready'); }
    catch (e) { toast.error(isForbidden(e) ? 'You do not have permission to export orders' : e.message); }
  };
  const filter = (set) => (e) => { set(e.target.value); setPage(1); };

  const rows = data?.rows || [];
  const columns = [
    { key: 'number', header: 'Order', width: 110, primary: true, render: (r) => <Link className={s.link} to={`/orders/${r.id}`} onClick={(e) => e.stopPropagation()}>#{r.number}</Link> },
    { key: 'buyer', header: 'Buyer', width: 250, primary: true },
    { key: 'items', header: 'Items', width: 160 },
    { key: 'amount', header: 'Amount', width: 120, render: (r) => formatMoney(r.amount) },
    { key: 'payment', header: 'Payment', width: 170, render: (r) => <PaymentBadge status={r.payment} /> },
    { key: 'tickets', header: 'Tickets', width: 140, hideBelow: 'md', render: (r) => (/^\d|Revoked|Refunded/.test(r.tickets) ? r.tickets : <span className={s.muted}>{r.tickets}</span>) },
    { key: 'created', header: 'Created', width: 110, hideBelow: 'md' },
    { key: 'more', header: '', width: 50, render: (r) => <button type="button" className={s.more} aria-label={`Open order ${r.number}`} onClick={(e) => { e.stopPropagation(); navigate(`/orders/${r.id}`); }}><Icon name="more" size={18} /></button> },
  ];

  return (
    <div className={s.page}>
      <PageHeader breadcrumb={[...COMMERCE_CRUMB, { label: 'Orders' }]} title="Tickets & Orders"
        subtitle="Tickets are issued only after the payment gateway confirms settlement (TK-004, TK-005). Paid through our own checkout and gateway (DEC-TK-01)."
        actions={<Button onClick={doExport}>Export…</Button>} />
      <CommerceTabs active="/orders" />
      {error && isForbidden(error) ? <EmptyState icon="shield" title="No access to orders" text="Order and payment data is limited to finance and owner roles." />
        : error ? <EmptyState tone="error" icon="shield" title="Could not load orders" text={error.message} action={<Button onClick={reload}>Try again</Button>} /> : (
          <Card padded={false} className={s.card}>
            <div className={s.toolbar}>
              <SearchInput className={s.search} value={q} onChange={setQ} placeholder="Search order #, buyer or email…" aria-label="Search orders" />
              <Select className={s.filter} value={payment} onChange={filter(setPayment)} aria-label="Payment filter"
                options={[{ value: '', label: 'Payment: All' }, ...ORDER_STATUS_LABELS.map((p) => ({ value: p, label: `Payment: ${p}` }))]} />
              <Select className={s.filter} value={pass} onChange={filter(setPass)} aria-label="Pass filter"
                options={[{ value: '', label: 'Pass: All' }, ...(passes || []).map((p) => ({ value: p.id, label: `Pass: ${p.name}` }))]} />
              <Select className={s.filter} value={days} onChange={filter(setDays)} aria-label="Date filter"
                options={[{ value: '', label: 'Date: Any' }, { value: '7', label: 'Date: Last 7 days' }, { value: '30', label: 'Date: Last 30 days' }]} />
              <span className={s.spacer} />
              <Button onClick={doExport}>Export</Button>
            </div>
            <DataTable className={s.flat} columns={columns} rows={rows} loading={loading && !data} onRowClick={(r) => navigate(`/orders/${r.id}`)} caption="Orders"
              empty={<EmptyState title="No orders match" text="Try a different search or filter." />} />
            <div className={s.footer}><Pagination page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onChange={setPage} /></div>
          </Card>
        )}
    </div>
  );
}

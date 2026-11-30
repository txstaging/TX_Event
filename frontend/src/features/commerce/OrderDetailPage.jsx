'use client';

import { useState } from 'react';
import { useParams } from '@/lib/router';
import { Avatar, Banner, Button, Card, DataTable, EmptyState, Icon, Skeleton, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync, useDisclosure } from '@/lib/hooks';
import { formatMoney } from '@/lib/format';
import { isForbidden } from '@/lib/txAdapt';
import { commerceApi } from './api';
import { PaymentBadge, TicketBadge } from './components/shared';
import { RequestRefundDialog } from './components/RefundDialogs';
import TicketActionDialog from './components/TicketActionDialog';
import s from './commerce.module.css';

/** TK-05 Order details. */
export default function OrderDetailPage() {
  const { orderId } = useParams();
  const toast = useToast();
  const dlg = useDisclosure();
  const [ticket, setTicket] = useState(null);
  const { data: o, loading, error, reload } = useAsync(() => commerceApi.order(orderId), [orderId]);

  if (error && isForbidden(error)) return <EmptyState icon="shield" title="No access to orders" text="Order and payment data is limited to finance and owner roles." action={<Button to="/passes">Back to pass types</Button>} />;
  if (error && error.status === 404) return <EmptyState icon="ticket" title="Order not found" text="There is no such order for this event." action={<Button to="/orders">Back to orders</Button>} />;
  if (error) return <EmptyState tone="error" icon="shield" title="Could not load the order" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  if (loading && !o) return <div className={s.page}><Skeleton height={90} /><Skeleton height={360} /></div>;
  if (!o) return <EmptyState icon="ticket" title="Order not found" text="There is no such order for this event." action={<Button to="/orders">Back to orders</Button>} />;

  const money = formatMoney(o.amount, o.currency);
  const canRefund = ['paid', 'partially_refunded'].includes(o.paymentKey) && o.remaining > 0;
  const ticketCols = [
    { key: 'id', header: 'Ticket', width: 160, primary: true },
    { key: 'holder', header: 'Holder', width: 170, render: (r) => <div className={s.avatarCell}><Avatar name={r.holder} size={32} />{r.holder}</div> },
    { key: 'pass', header: 'Pass', width: 120 },
    { key: 'status', header: 'Status', width: 130, render: (r) => <TicketBadge status={r.status} /> },
    { key: 'action', header: 'Action', render: (r) => (['active', 'pending'].includes(r.statusKey) ? <button type="button" className={s.link} onClick={() => setTicket(r)}>Revoke / reissue…</button> : <span className={s.muted}>—</span>) },
  ];
  const attemptCols = [
    { key: 'n', header: 'Attempt', width: 100, render: (r) => `#${r.n}` },
    { key: 'status', header: 'Gateway status', width: 170, render: (r) => <PaymentBadge status={r.status} /> },
    { key: 'verified', header: 'Verified', width: 170, render: (r) => (r.verified === 'Signature OK' ? <span className={s.verified}><Icon name="check" size={16} />{r.verified}</span> : <span className={s.muted}>{r.verified}</span>) },
    { key: 'amount', header: 'Amount', width: 142, render: (r) => formatMoney(r.amount, o.currency) },
    { key: 'time', header: 'Time' },
  ];

  return (
    <div className={s.page}>
      <PageHeader breadcrumb={[{ label: 'Tickets & Orders', to: '/passes' }, { label: 'Orders', to: '/orders' }, { label: `#${o.number}` }]} title={`Order #${o.number}`}
        subtitle={`${o.buyer} · ${o.paidAt ? `paid ${o.paidAt}` : o.payment.toLowerCase()} · ${money}`}
        actions={<>
          <PaymentBadge status={o.payment} />
          {/* GAP: the backend has an invoice number but no invoice document/PDF endpoint yet. */}
          <Button icon="dl" onClick={() => toast.info(`Invoice ${o.invoice} · PDF download is not available yet`)} disabled={o.invoice === '—'}>Download invoice</Button>
          <Button variant="primary" onClick={dlg.onOpen} disabled={!canRefund}>Request refund</Button>
        </>} />

      <div className="grid-main-side">
        <div className={s.page}>
          <Card title="Tickets" subtitle="Statuses per §9.2 · QR is opaque and unique (TK-006)" padded={false}>
            <DataTable className={s.flat} columns={ticketCols} rows={o.ticketRows} rowKey="id" caption="Tickets"
              empty={<EmptyState title="No tickets issued" text="Tickets are issued once the gateway confirms settlement." />} />
          </Card>
          <Card title="Payment attempts" subtitle="Gateway callbacks are signature-verified and idempotent (TK-005)" padded={false}>
            <DataTable className={s.flat} columns={attemptCols} rows={o.attempts} rowKey="n" caption="Payment attempts"
              empty={<EmptyState title="No payment attempts" text="No payment has been started for this order." />} />
          </Card>
          <Card title="Ticket status history" subtitle="Immutable audit (TK-007)">
            <ul className={s.list}>
              {o.history.length ? o.history.map((t) => <li key={t}><span><Icon name="clock" size={16} /></span>{t}</li>) : <li className={s.muted}>No ticket events yet.</li>}
            </ul>
          </Card>
        </div>

        <div className={s.stackCard}>
          <Card title="Order summary">
            <dl className={s.dl}>
              <div><dt>Pass</dt><dd>{o.items}</dd></div>
              <div><dt>Subtotal</dt><dd>{money}</dd></div>
              <div><dt>Fees / taxes</dt><dd>{o.fees}</dd></div>
              <div><dt>Total paid</dt><dd>{o.paidAt ? money : formatMoney(0, o.currency)}</dd></div>
              {o.refunded > 0 && <div><dt>Refunded</dt><dd>{formatMoney(o.refunded, o.currency)}</dd></div>}
              <div><dt>Invoice</dt><dd>{o.invoice}</dd></div>
            </dl>
          </Card>
          {o.refunds.length > 0 && (
            <Card title="Refund requests">
              <ul className={s.list}>{o.refunds.map((r) => <li key={r.id}><span><Icon name="clock" size={16} /></span>{r.code} · {formatMoney(r.amount, o.currency)} · {r.status}</li>)}</ul>
            </Card>
          )}
          <Banner tone="warning" title="Refunds need two approvals">Finance requests the refund and the Owner approves it before the gateway pays it back. An approved refund cancels the ticket.</Banner>
        </div>
      </div>

      <TicketActionDialog ticket={ticket} onClose={() => setTicket(null)} onDone={reload} />
      <RequestRefundDialog open={dlg.open} onClose={dlg.onClose} order={o} onRequested={reload} />
    </div>
  );
}

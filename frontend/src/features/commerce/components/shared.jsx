'use client';

import { useNavigate } from '@/lib/router';
import { Badge, Tabs } from '@/components/ui';
import { useAsync } from '@/lib/hooks';
import { formatNumber } from '@/lib/format';
import { commerceApi } from '../api';

export const COMMERCE_CRUMB = [{ label: 'Audience & commerce' }, { label: 'Tickets & Orders', to: '/passes' }];

const PAYMENT_TONE = { Paid: 'success', Pending: 'warning', Failed: 'error', Refunded: 'neutral', 'Refund requested': 'warning', Cancelled: 'neutral', 'Partially refunded': 'warning' };
export const PaymentBadge = ({ status }) => <Badge tone={PAYMENT_TONE[status] || 'neutral'} dot>{status}</Badge>;

const REFUND_TONE = { 'Awaiting approval': 'warning', 'Gateway pending': 'info', Refunded: 'neutral', Rejected: 'error', Failed: 'error' };
export const RefundBadge = ({ status }) => <Badge tone={REFUND_TONE[status] || 'neutral'} dot>{status}</Badge>;

const PASS_TONE = { 'On sale': 'success', Hidden: 'neutral', 'Sold out': 'warning', Draft: 'neutral', Paused: 'warning', Archived: 'neutral' };
export const PassStatusBadge = ({ status }) => <Badge tone={PASS_TONE[status] || 'neutral'} dot>{status}</Badge>;

const TICKET_TONE = { Active: 'success', Revoked: 'error', 'Checked in': 'info', Refunded: 'neutral', Pending: 'warning', Expired: 'neutral' };
export const TicketBadge = ({ status }) => <Badge tone={TICKET_TONE[status] || 'neutral'} dot>{status}</Badge>;

/** Section tabs shared by the pass types, orders and refunds screens (TK-01/04/07). */
export function CommerceTabs({ active }) {
  const navigate = useNavigate();
  const { data } = useAsync(() => commerceApi.counts(), []);
  const c = data || {};
  const n = (v) => (v == null ? undefined : formatNumber(v));
  return (
    <Tabs value={active} onChange={(v) => navigate(v)} items={[
      { value: '/passes', label: 'Pass types', count: n(c.passes) },
      { value: '/orders', label: 'Orders', count: n(c.orders) },
      { value: '/refunds', label: 'Refund requests', count: n(c.refunds) },
    ]} />
  );
}

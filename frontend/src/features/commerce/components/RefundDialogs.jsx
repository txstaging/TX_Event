'use client';

import { useEffect, useState } from 'react';
import { Banner, Button, Field, Input, Modal, Select, Textarea, useToast } from '@/components/ui';
import { formatMoney } from '@/lib/format';
import { useSession } from '@/app/session';
import { fieldErrors, isForbidden } from '@/lib/txAdapt';
import { commerceApi } from '../api';
import { REFUND_REASONS } from '../mock';
import s from './RefundDialogs.module.css';

const STEPS = ['Finance requests', 'Owner approval', 'Gateway refund'];
const StepList = ({ current }) => (
  <ol className={s.steps} aria-label="Approval steps">
    {STEPS.map((t, i) => <li key={t} className={i < current ? s.done : i === current ? s.now : ''}><span>{i + 1}</span>{t}</li>)}
  </ol>
);

/** DLG · TK-07a Request refund — opened from order details. */
export function RequestRefundDialog({ open, onClose, order, onRequested }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState('');
  useEffect(() => { if (open) { setReason(''); setAmount(String((order?.remaining ?? 0) / 100)); setNote(''); setErrors({}); setBanner(''); } }, [open, order]);
  if (!order) return null;

  const submit = async () => {
    const err = {};
    const n = Number(amount);
    if (!reason) err.reason = 'Choose a reason for the refund.';
    if (amount === '' || Number.isNaN(n) || n <= 0) err.amount = 'Enter an amount greater than 0.';
    else if (Math.round(n * 100) > order.remaining) err.amount = `Amount can't exceed ${formatMoney(order.remaining, order.currency)}.`;
    setErrors(err);
    if (Object.keys(err).length) return;
    setBusy(true); setBanner('');
    try {
      await commerceApi.requestRefund({ orderId: order.id, buyer: order.buyer, amount: Math.round(n * 100), reason: note.trim() ? `${reason}: ${note.trim()}` : reason });
      toast.success(`Refund requested for order #${order.number} · waiting for Owner approval`);
      onRequested?.();
      onClose();
    } catch (e) {
      const fe = fieldErrors(e);
      if (e.code === 'REFUND_EXCEEDS_REMAINING') setErrors({ amount: e.message });
      else if (fe.amountMinor || fe.reason) setErrors({ amount: fe.amountMinor, reason: fe.reason });
      else if (isForbidden(e)) setBanner('You do not have permission to request refunds.');
      else setBanner(e.message);
    } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Request refund" subtitle={`Order #${order.number} · ${order.buyer} · ${formatMoney(order.amount, order.currency)}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={submit}>Request refund</Button></>}>
      <StepList current={0} />
      {banner && <Banner tone="error">{banner}</Banner>}
      <Field label="Reason" required error={errors.reason}>{(p) => <Select {...p} value={reason} onChange={(e) => setReason(e.target.value)} invalid={!!errors.reason} placeholder="Select a reason" options={REFUND_REASONS} />}</Field>
      <Field label="Refund amount (EGP)" required error={errors.amount} hint={`Up to ${formatMoney(order.remaining, order.currency)}`}>{(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} invalid={!!errors.amount} />}</Field>
      <Field label="Note for the approver">{(p) => <Textarea {...p} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional context" />}</Field>
      <Banner tone="info">Approved refunds cancel the ticket and are paid back through the original payment gateway.</Banner>
    </Modal>
  );
}

/** DLG · TK-07b Approve refund step — Owner approval, then gateway confirmation. */
export function ApproveStepDialog({ open, onClose, refund, onDone }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);
  const [banner, setBanner] = useState('');
  const { user } = useSession();
  // Only the organizer owner holds refunds.approve; other roles (e.g. finance + supervisor) can request but not decide.
  const canDecide = !user?.roleKey || user.roleKey === 'owner';
  useEffect(() => { if (open) { setNote(''); setError(''); setBanner(''); } }, [open, refund?.id]);
  if (!refund) return null;
  const gateway = refund.status === 'Gateway pending';
  const actionable = refund.status === 'Awaiting approval' && canDecide;

  const decide = async (decision) => {
    if (decision === 'reject' && !note.trim()) { setError('Add a note explaining why the refund is rejected.'); return; }
    setBusy(decision); setBanner('');
    try {
      const res = await commerceApi.decideRefund(refund.id, decision, note);
      if (decision === 'reject') toast.success(`${refund.code} rejected · the request is closed`);
      else toast.success(res?.status === 'Refunded' ? `${refund.code} approved and refunded · ticket cancelled` : `${refund.code} approved · sent to the payment gateway`);
      onDone?.();
      onClose();
    } catch (e) {
      if (e.status === 409) { setBanner(e.message); onDone?.(); }
      else if (isForbidden(e)) setBanner('Only the organizer owner can approve or reject refunds.');
      else setBanner(e.message);
    } finally { setBusy(null); }
  };

  return (
    <Modal open={open} onClose={onClose} title={gateway ? 'Gateway refund in progress' : 'Approve refund step'} subtitle={`${refund.code} · order #${refund.orderNumber} · ${refund.buyer}`}
      footer={actionable ? (
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" loading={busy === 'reject'} onClick={() => decide('reject')}>Reject</Button>
          <Button variant="primary" loading={busy === 'approve'} onClick={() => decide('approve')}>Approve step</Button>
        </>
      ) : <Button onClick={onClose}>Close</Button>}>
      <StepList current={refund.statusKey === 'refunded' || gateway ? 2 : refund.statusKey === 'rejected' ? 1 : 1} />
      {banner && <Banner tone="error">{banner}</Banner>}
      <dl className={s.facts}>
        <div><dt>Amount</dt><dd>{formatMoney(refund.amount)}</dd></div>
        <div><dt>Requested by</dt><dd>{refund.by}</dd></div>
        <div><dt>Reason</dt><dd>{refund.reason}</dd></div>
        <div><dt>Current step</dt><dd>{refund.step}</dd></div>
        {refund.note && <div><dt>Rejection note</dt><dd>{refund.note}</dd></div>}
      </dl>
      {actionable && !gateway && (
        <Field label="Decision note" error={error} hint="Required when rejecting">{(p) => <Textarea {...p} rows={3} invalid={!!error} value={note} onChange={(e) => { setNote(e.target.value); setError(''); }} />}</Field>
      )}
      {gateway && <Banner tone="warning">Approved. The gateway is paying this refund back; it completes automatically when the gateway confirms, and the ticket is already cancelled.</Banner>}
      {refund.status === 'Awaiting approval' && !canDecide && <Banner tone="warning">Only the organizer owner can approve or reject refunds. You can follow the request here.</Banner>}
      {!actionable && !gateway && refund.status !== 'Awaiting approval' && <Banner tone="info">This request is {refund.status.toLowerCase()} and can no longer be changed.</Banner>}
    </Modal>
  );
}

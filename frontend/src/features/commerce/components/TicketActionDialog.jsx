'use client';

import { useEffect, useState } from 'react';
import { Banner, Button, Field, Modal, Segmented, Select, Textarea, useToast } from '@/components/ui';
import { fieldErrors, isForbidden } from '@/lib/txAdapt';
import { commerceApi } from '../api';

const REASONS = [
  { value: 'duplicate_issue', label: 'Duplicate ticket' },
  { value: 'holder_correction', label: 'Holder correction' },
  { value: 'fraud', label: 'Suspected fraud' },
  { value: 'admin_revoke', label: 'Administrative decision' },
  { value: 'other', label: 'Other' },
];

/** DLG · TK-05 Revoke or reissue one ticket (tickets.manage). Reissue revokes the old QR and creates a new ticket. */
export default function TicketActionDialog({ ticket, onClose, onDone }) {
  const toast = useToast();
  const [action, setAction] = useState('revoke');
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState({});
  const [banner, setBanner] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (ticket) { setAction('revoke'); setReasonCode(''); setNote(''); setErrors({}); setBanner(''); } }, [ticket]);
  if (!ticket) return null;

  const submit = async () => {
    if (!reasonCode) { setErrors({ reasonCode: 'Choose a reason.' }); return; }
    setBusy(true); setBanner(''); setErrors({});
    try {
      await commerceApi.ticketAction(ticket.ticketId, action, { reasonCode, note });
      toast.success(action === 'revoke' ? `${ticket.id} revoked` : `${ticket.id} reissued with a new QR`);
      onDone?.();
      onClose();
    } catch (e) {
      const fe = fieldErrors(e);
      if (Object.keys(fe).length) setErrors(fe);
      else setBanner(isForbidden(e) ? 'You do not have permission to change tickets.' : e.message);
    } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title="Revoke or reissue ticket" subtitle={`${ticket.id} · ${ticket.holder} · ${ticket.pass}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant={action === 'revoke' ? 'danger' : 'primary'} loading={busy} onClick={submit}>{action === 'revoke' ? 'Revoke ticket' : 'Reissue ticket'}</Button></>}>
      {banner && <Banner tone="error">{banner}</Banner>}
      <Segmented value={action} onChange={setAction} items={[{ value: 'revoke', label: 'Revoke' }, { value: 'reissue', label: 'Reissue (new QR)' }]} />
      <Field label="Reason" required error={errors.reasonCode}>{(p) => <Select {...p} value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} invalid={!!errors.reasonCode} placeholder="Select a reason" options={REASONS} />}</Field>
      <Field label="Note" error={errors.note}>{(p) => <Textarea {...p} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional context for the audit log" />}</Field>
      <Banner tone="info">Both actions are immutable and audited. A revoked ticket can no longer be scanned.</Banner>
    </Modal>
  );
}

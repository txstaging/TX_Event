'use client';

import { useEffect, useState } from 'react';
import { Banner, Button, Field, Modal, Select, Textarea } from '@/components/ui';
import { decisions } from '../mock';
import s from '../checkin.module.css';

const REASONS = ['Ticket verified at help desk', 'Scanner fault', 'VIP / guest of organizer', 'Other (explain below)'];

/** DLG · CI-05 Override denied scan (Supervisor). Requires a reason; the override is audited. */
export default function OverrideDialog({ scan, onClose, onConfirm }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  useEffect(() => { setReason(''); setNote(''); setErrors({}); setBusy(false); setFailure(null); }, [scan]);

  const submit = async () => {
    const e = {};
    if (!reason) e.reason = 'Choose a reason for the override.';
    if (reason.startsWith('Other') && !note.trim()) e.note = 'Explain the override.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    setFailure(null);
    try {
      await onConfirm(note.trim() ? `${reason}: ${note.trim()}` : reason);
    } catch (err) {
      setBusy(false);
      if (err.status === 422) setErrors({ note: err.details?.[0]?.message || err.message });
      else if (err.status === 403) setFailure('Only a supervisor can override a denied scan. Ask a supervisor to do this.');
      else setFailure(err.message || 'The override could not be saved. Try again.');
    }
  };

  return (
    <Modal open={!!scan} onClose={onClose} title="Override denied scan" subtitle="Supervisor action — recorded in the audit log"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={submit}>Override &amp; admit</Button></>}>
      {scan && (
        <div className="stack" style={{ gap: 16 }}>
          <dl className={s.facts}>
            <dt>Ticket</dt><dd>{scan.ticket}</dd>
            <dt>Attendee</dt><dd>{scan.attendee}</dd>
            <dt>Zone</dt><dd>{scan.zone} · {scan.device}</dd>
            <dt>Decision</dt><dd>{decisions[scan.decision]?.label ?? scan.decision}</dd>
          </dl>
          {failure && <Banner tone="error" title="Override not saved">{failure}</Banner>}
          <Banner tone="warning">An override admits this ticket despite the denial. It cannot be undone.</Banner>
          <Field label="Reason" required error={errors.reason}>
            {(p) => <Select {...p} invalid={!!errors.reason} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Select a reason" options={REASONS} />}
          </Field>
          <Field label="Note" error={errors.note} hint="Optional unless the reason is “Other”.">
            {(p) => <Textarea {...p} invalid={!!errors.note} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
        </div>
      )}
    </Modal>
  );
}

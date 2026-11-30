'use client';

import { useEffect, useState } from 'react';
import { ConfirmDialog, Field, Input } from '@/components/ui';

/** DLG · PA-02a Hide event — a reason is required and shared with the organization's owner. */
export function HideEventDialog({ event, onClose, onConfirm, loading }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { setReason(''); setError(''); }, [event]);
  const confirm = () => {
    if (!reason.trim()) return setError('Shared with the organization’s owner');
    onConfirm(reason.trim());
  };
  return (
    <ConfirmDialog open={!!event} onClose={onClose} onConfirm={confirm} loading={loading} title={`Hide “${event?.name}” from the platform?`} confirmLabel="Hide event">
      <p>Attendees can’t find or open it while it’s hidden. The organization keeps all its data and can still manage it.</p>
      <Field label="Reason" required error={error} hint="Shared with the organization’s owner">
        {(p) => <Input {...p} value={reason} invalid={!!error} onChange={(e) => { setReason(e.target.value); setError(''); }} autoFocus />}
      </Field>
    </ConfirmDialog>
  );
}

/** DLG · PA-02b Delete event. */
export function DeleteEventDialog({ event, onClose, onConfirm, loading }) {
  return (
    <ConfirmDialog open={!!event} onClose={onClose} onConfirm={onConfirm} loading={loading} tone="danger" title={`Delete “${event?.name}”?`} confirmLabel="Delete event">
      <p>The event and its pages are removed from the platform for everyone. This can’t be undone.</p>
    </ConfirmDialog>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { Banner, Button, Field, Input, Modal, useToast } from '@/components/ui';
import { agendaApi } from '../api';

/**
 * DLG AG-05a — confirm and delete. The API refuses to delete a published session or one attendees saved (409):
 * then the dialog explains why and offers the safe alternative (unpublish / cancel with a reason).
 */
export default function DeleteSessionDialog({ session, onClose, onDeleted }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(null); // { code, message, savedBy }
  const [reason, setReason] = useState('');
  const [reasonErr, setReasonErr] = useState('');
  const [fail, setFail] = useState('');
  useEffect(() => { setBlocked(null); setReason(''); setReasonErr(''); setFail(''); }, [session?.id]);
  if (!session) return null;

  const done = (msg) => { toast.success(msg); onDeleted?.(session); onClose(); };
  const run = async (work, msg) => {
    setBusy(true); setFail('');
    try { await work(); done(msg); } catch (err) {
      if (err.status === 409 && ['SESSION_PUBLISHED', 'SESSION_HAS_SAVERS'].includes(err.code)) setBlocked({ code: err.code, message: err.message, savedBy: err.details?.savedBy || 0 });
      else if (err.status === 403) setFail('You do not have permission to change sessions.');
      else setFail(err.message || 'Something went wrong. Try again.');
    } finally { setBusy(false); }
  };
  const remove = () => run(() => agendaApi.removeSession(session.id), `Session “${session.title}” deleted`);
  const unpublish = () => run(() => agendaApi.unpublishSession(session.id), `“${session.title}” unpublished`);
  const cancel = () => {
    if (!reason.trim()) { setReasonErr('Tell attendees why it is cancelled'); return; }
    run(() => agendaApi.cancelSession(session.id, reason.trim()), `“${session.title}” cancelled`);
  };

  const preferUnpublish = blocked?.code === 'SESSION_PUBLISHED' && !blocked.savedBy;
  const footer = blocked
    ? <><Button onClick={onClose}>Keep session</Button>{preferUnpublish ? <Button variant="primary" loading={busy} onClick={unpublish}>Unpublish instead</Button> : <Button variant="danger" loading={busy} onClick={cancel}>Cancel session instead</Button>}</>
    : <><Button onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} onClick={remove}>Delete session</Button></>;

  return (
    <Modal open onClose={onClose} size="sm" title={blocked ? `Can’t delete “${session.title}”` : `Delete “${session.title}”?`} footer={footer}>
      {blocked ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Banner tone="warning" icon="warn" title={preferUnpublish ? 'A published session can’t be deleted' : 'Attendees have saved this session'}>{blocked.message}</Banner>
          {!preferUnpublish && (
            <Field label="Cancellation reason" required error={reasonErr} hint="Attendees who saved it will see it as cancelled.">
              {(p) => <Input {...p} invalid={!!reasonErr} value={reason} onChange={(e) => { setReason(e.target.value); setReasonErr(''); }} />}
            </Field>
          )}
        </div>
      ) : (
        <>
          {fail && <Banner tone="error" title="Could not delete">{fail}</Banner>}
          <p>It is removed from the agenda.{session.saved ? ` ${session.saved} attendees saved it.` : ''} This can’t be undone.</p>
        </>
      )}
    </Modal>
  );
}

'use client';

import { Banner, ConfirmDialog, EventStatusBadge, Icon } from '@/components/ui';
import s from './Dialogs.module.css';

/** DLG EV-04a — discard unsaved changes. */
export function DiscardDialog({ open, onClose, onConfirm }) {
  return (
    <ConfirmDialog open={open} onClose={onClose} onConfirm={onConfirm} tone="danger" title="Discard unsaved changes?" confirmLabel="Discard changes" cancelLabel="Keep editing">
      <p>You have edits on this event that haven’t been saved. If you leave now they will be lost.</p>
    </ConfirmDialog>
  );
}

const IMPACT = {
  Open: ['Registration and ticket sales start according to each pass type’s sales window.', 'Attendees can see the event in the app.'],
  Closed: ['New registrations and ticket sales stop immediately.', 'Check-in, agenda and attendee content stay available.', 'You can reopen later by contacting a platform admin.'],
  Archived: ['The event becomes read-only and leaves the active list.', 'Reports and audit history remain available.'],
};

/** DLG EV-05a (publish) and EV-05b (Open → Closed and the other lifecycle moves). */
export function StatusDialog({ open, onClose, onConfirm, from, to, loading, blocking = [], error }) {
  if (!to) return null;
  const publish = to === 'Published';
  const title = publish ? 'Publish event' : `Change status ${from} → ${to}`;
  const blocked = publish && blocking.length > 0;
  const impact = IMPACT[to] || [];
  return (
    <ConfirmDialog open={open} onClose={onClose} onConfirm={onConfirm} loading={loading} title={title}
      tone={to === 'Closed' || to === 'Archived' ? 'danger' : 'primary'}
      confirmLabel={publish ? 'Publish event' : `Move to ${to}`}>
      <div className={s.flow}><EventStatusBadge status={from} /><Icon name="down" size={16} className={s.arrow} /><EventStatusBadge status={to} /></div>
      {publish ? (
        <p>Publishing makes the event visible in the attendee app and web once it opens. A new version is recorded in the history (PL-005).</p>
      ) : (
        <ul className={s.list}>{impact.map((t) => <li key={t}>{t}</li>)}</ul>
      )}
      {blocked && <Banner tone="error" title="Resolve before publishing">{blocking.join(' · ')}</Banner>}
      {error && <Banner tone="error" title="Could not change the status">{error}</Banner>}
    </ConfirmDialog>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { Link, useParams } from '@/lib/router';
import { Banner, Button, Card, DataTable, EmptyState, Field, Icon, Input, Modal, Select, Skeleton, Tabs, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { fieldErrors, fmtDayTime, isForbidden } from '@/lib/txAdapt';
import { attendeesApi } from './api';
import { StatusBadge } from './components/parts';
import s from './AttendeeDetailPage.module.css';

const TABS = ['Profile', 'Tickets & orders', 'Check-ins', 'Consents', 'Meetings', 'Activity log'].map((v) => ({ value: v, label: v }));

const consentCols = [
  { key: 'purpose', header: 'Purpose', render: (c) => <span className={s.strong}>{c.purpose}</span> },
  { key: 'state', header: 'State', render: (c) => <StatusBadge status={c.granted ? 'Granted' : 'Not granted'} /> },
  { key: 'since', header: 'Since' },
  { key: 'source', header: 'Source' },
];
const ticketCols = [
  { key: 'id', header: 'Ticket', render: (t) => <Link className={s.link} to={`/orders/${t.orderId}`}>{t.id}</Link> },
  { key: 'pass', header: 'Pass' },
  { key: 'status', header: 'Status', render: (t) => <StatusBadge status={t.status} /> },
  { key: 'order', header: 'Order' },
];

function Facts({ items }) {
  return (
    <dl className={s.facts}>
      {items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

/** AT-02 Attendee details — Profile & consents. */
export default function AttendeeDetailPage() {
  const { attendeeId } = useParams();
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => attendeesApi.get(attendeeId), [attendeeId]);
  const [tab, setTab] = useState('Profile');
  const [att, setAtt] = useState(null);
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState({});
  const [errs, setErrs] = useState({});
  const [banner, setBanner] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setAtt(data); }, [data]);

  if (error && isForbidden(error)) return <EmptyState icon="shield" title="No access to this attendee" text="Your role does not include attendee data." action={<Button to="/attendees">Back to attendees</Button>} />;
  if (error && error.status === 404) return <EmptyState icon="users" title="Attendee not found" text="This person is not registered for the current event." action={<Button to="/attendees">Back to attendees</Button>} />;
  if (error) return <EmptyState tone="error" icon="shield" title="Could not load this attendee" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  if (loading || !att) {
    return (
      <div className={s.page}>
        <PageHeader title="Attendee" subtitle="Loading…" />
        <Skeleton height={320} radius={16} />
      </div>
    );
  }

  const startEdit = () => {
    setDraft({ fullName: att.name, company: att.company === '–' ? '' : att.company, headline: att.headline, phone: att.phone, preferredLanguage: att.languageCode, reason: '' });
    setErrs({}); setBanner(''); setEdit(true);
  };
  const save = async (e) => {
    e.preventDefault();
    const err = {};
    if (!draft.fullName.trim()) err.fullName = 'Enter the full name.';
    if (draft.reason.trim().length < 3) err.reason = 'Give a reason (at least 3 characters). It is logged with your name.';
    setErrs(err); setBanner('');
    if (Object.keys(err).length) return;
    setBusy(true);
    try {
      const next = await attendeesApi.correct(attendeeId, draft, att);
      if (!next) { setEdit(false); toast.info('Nothing to correct: no field was changed'); return; }
      setAtt(next); setEdit(false);
      toast.success('Profile corrected · logged in the audit trail (RG-007)');
    } catch (ex) {
      const fe = fieldErrors(ex);
      if (Object.keys(fe).length) { setErrs(fe); setBanner('Some fields need attention.'); }
      else if (isForbidden(ex)) setBanner('You do not have permission to correct attendee profiles.');
      else setBanner(ex.message);
    } finally { setBusy(false); }
  };

  const profile = (
    <Card title="Profile" subtitle="Owned by the attendee (RG-002). Admin corrections are audited (RG-007).">
      <Facts items={[
        ['Full name', att.name], ['Email (verified)', att.email],
        ['Company · role', `${att.company} · ${att.role}`], ['Interests', att.interests],
        ['Preferred language', att.language], ['Communication', att.communication],
        ['Phone', att.phone || '–'], ['Headline', att.headline || '–'],
      ]} />
    </Card>
  );
  const consents = (
    <Card padded={false} title="Consent states" subtitle="Distinct per purpose (RG-006) · changed only by the attendee (RG-005)" className={s.tableCard}>
      <DataTable className={s.flat} columns={consentCols} rows={att.consentStates} caption="Consent states" />
    </Card>
  );
  const tickets = (
    <Card padded={false} title="Tickets" subtitle="TK-006 · TK-007" action={att.tickets[0] ? <Button to={`/orders/${att.tickets[0].orderId}`}>Open order</Button> : undefined} className={s.tableCard}>
      <DataTable className={s.flat} columns={ticketCols} rows={att.tickets} rowKey="ticketId" caption="Tickets"
        empty={<EmptyState icon="ticket" title="No tickets" text="This person has not been issued a ticket for this event." />} />
    </Card>
  );
  const changeList = (
    <ul className={s.changes}>
      {att.changes.length ? att.changes.map((c) => <li key={c.id}><Icon name="clock" size={16} /><span>{c.text}</span></li>) : <li><span>No changes recorded yet.</span></li>}
    </ul>
  );

  let main;
  if (tab === 'Profile') main = <>{profile}{consents}{tickets}</>;
  else if (tab === 'Consents') main = consents;
  else if (tab === 'Tickets & orders') main = tickets;
  else if (tab === 'Activity log') main = <Card title="Activity log" subtitle="RG-007 · audited">{changeList}</Card>;
  else if (tab === 'Check-ins') {
    const rows = att.tickets.filter((t) => t.checkedInAt).map((t) => ({ id: t.id, pass: t.pass, at: fmtDayTime(t.checkedInAt) }));
    main = rows.length ? (
      <Card padded={false} title="Check-ins" subtitle="Entry scans recorded for this attendee" className={s.tableCard}>
        <DataTable className={s.flat} columns={[{ key: 'id', header: 'Ticket' }, { key: 'pass', header: 'Pass' }, { key: 'at', header: 'Checked in' }]} rows={rows} caption="Check-ins" />
      </Card>
    ) : <Card><EmptyState icon="clock" title="No check-ins yet" text="This attendee has not been scanned at a gate." /></Card>;
  } else {
    // GAP: the attendee endpoint returns no meetings.
    main = <Card><EmptyState icon="clock" title="No meetings to show" text="Meetings are not part of the attendee record yet." /></Card>;
  }

  return (
    <div className={s.page}>
      <PageHeader title={att.name} subtitle={att.summary}
        breadcrumb={[{ label: 'Registration & Attendees', to: '/attendees' }, { label: att.name }]}
        actions={<><StatusBadge status={att.ticket} /><Button onClick={startEdit}>Correct profile…</Button></>}>
        <Tabs items={TABS} value={tab} onChange={setTab} />
      </PageHeader>

      <div className={s.layout}>
        <div className={s.main}>{main}</div>
        <Card title="Recent changes" subtitle="RG-007 · audited" className={s.side}>{changeList}</Card>
      </div>

      <Modal open={edit} onClose={() => setEdit(false)} title="Correct profile" subtitle="Corrections are logged with your name (RG-007)"
        footer={<><Button onClick={() => setEdit(false)}>Cancel</Button><Button variant="primary" type="submit" form="correct-form" loading={busy}>Save correction</Button></>}>
        <form id="correct-form" onSubmit={save} className={s.form} noValidate>
          {banner && <Banner tone="error">{banner}</Banner>}
          <Field label="Full name" required error={errs.fullName}>{(p) => <Input {...p} value={draft.fullName || ''} onChange={(e) => setDraft({ ...draft, fullName: e.target.value })} />}</Field>
          <Field label="Company" error={errs.answers}>{(p) => <Input {...p} value={draft.company || ''} onChange={(e) => setDraft({ ...draft, company: e.target.value })} />}</Field>
          <Field label="Headline" error={errs.headline}>{(p) => <Input {...p} value={draft.headline || ''} onChange={(e) => setDraft({ ...draft, headline: e.target.value })} />}</Field>
          <Field label="Phone" error={errs.phone} hint="Shown masked unless your role can edit attendees">{(p) => <Input {...p} value={draft.phone || ''} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />}</Field>
          <Field label="Preferred language">{(p) => <Select {...p} value={draft.preferredLanguage || 'en'} onChange={(e) => setDraft({ ...draft, preferredLanguage: e.target.value })} options={[{ value: 'en', label: 'English' }, { value: 'ar', label: 'Arabic' }]} />}</Field>
          <Field label="Reason for the correction" required error={errs.reason}>{(p) => <Input {...p} value={draft.reason || ''} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} placeholder="e.g. attendee request" />}</Field>
        </form>
      </Modal>
    </div>
  );
}

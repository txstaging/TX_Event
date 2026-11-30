'use client';

import { useEffect, useState } from 'react';
import { useNavigate, useParams } from '@/lib/router';
import { Badge, Banner, Button, Card, EmptyState, Field, Icon, Input, Select, Skeleton, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { fieldErrors } from '@/lib/formErrors';
import { timeAgo } from '@/lib/tz';
import { agendaApi, BOOKING_RULES, accessLabel } from './api';
import { findConflicts, toMin } from './mock';
import DeleteSessionDialog from './components/DeleteSessionDialog';
import SpeakersCard from './components/SpeakersCard';
import s from './SessionEditPage.module.css';

const BLANK = { id: null, title: '', titleAr: '', day: '', start: '', end: '', roomId: '', trackId: '', typeId: '', speakers: '—', speakerList: [], capacity: '', booked: 0, accessGroup: '', bookingRule: '', status: 'Draft' };
const roomLabel = (r) => `${r.name}${r.track ? ` · ${r.track}` : ''}`;
// backend field -> form field (for 422 messages)
const FIELD = { title: 'title', startsAt: 'start', endsAt: 'end', roomId: 'roomId', sessionTypeId: 'type', trackId: 'trackId', capacity: 'capacity', speakers: 'speakers' };

/** Collect field errors (including the real room/time overlap rule). */
function validate(f, sessions) {
  const e = {};
  if (!f.title.trim()) e.title = 'Title is required';
  if (!f.typeId) e.type = 'Choose a session type';
  if (!f.roomId) e.roomId = 'Choose a room';
  if (!f.day) e.day = 'Choose a day';
  if (!f.start) e.start = 'Start time is required';
  if (!f.end) e.end = 'End time is required';
  if (f.start && f.end && toMin(f.end) <= toMin(f.start)) e.end = 'End must be after the start time';
  const conflicts = !e.end && !e.start && !e.roomId && !e.day ? findConflicts(f, sessions) : [];
  if (conflicts.length) {
    const c = conflicts[0];
    e.roomId = `Room is already booked ${c.start}–${c.end} by “${c.title}”`;
    e.start = `Starts before “${c.title}” ends at ${c.end}`;
  }
  return { errors: e, conflicts };
}

/** AG-05 Edit session — overlap validation (also serves /agenda/sessions/new). */
export default function SessionEditPage() {
  const { sessionId } = useParams();
  const isNew = !sessionId;
  const nav = useNavigate();
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(async () => {
    const [overview, session] = await Promise.all([agendaApi.overview(), isNew ? null : agendaApi.getSession(sessionId)]);
    return { overview, session: isNew ? { ...BLANK, day: overview.days[0]?.value || '' } : session };
  }, [sessionId, isNew]);
  const changes = useAsync(() => (isNew ? Promise.resolve([]) : agendaApi.ruleChanges(sessionId)), [sessionId, isNew, data]);
  const [form, setForm] = useState(null);
  const [tried, setTried] = useState(false);
  const [del, setDel] = useState(false);
  const [busy, setBusy] = useState(null);
  const [srv, setSrv] = useState({}); // field errors from the API
  const [banner, setBanner] = useState(null); // { title, text }

  useEffect(() => { if (data?.session) { setForm({ ...data.session, capacity: data.session.capacity ?? '' }); setTried(false); setSrv({}); setBanner(null); } }, [data]);

  if (error) {
    if (error.status === 404) return <EmptyState icon="shield" title="Session not found" text="It may have been deleted." action={<Button to="/agenda/sessions">Back to sessions</Button>} />;
    if (error.status === 403) return <EmptyState icon="shield" title="No access" text="Your role cannot view the agenda." />;
    return <EmptyState tone="error" icon="shield" title="Could not load the session" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  }
  if (!loading && data && !data.session) return <EmptyState icon="shield" title="Session not found" text="It may have been deleted." action={<Button to="/agenda/sessions">Back to sessions</Button>} />;
  if (loading || !data || !form) return <><Skeleton height={36} width="40%" /><Skeleton height={74} radius={12} /><Skeleton height={400} radius={16} /></>;

  const { rooms, tracks, types, sessions, days } = data.overview;
  const cancelled = form.status === 'Cancelled';
  const { errors, conflicts } = validate(form, sessions.filter((x) => x.status !== 'Cancelled'));
  // Overlap is shown live; "required" style errors only after the first save/publish attempt.
  const live = (k) => srv[k] || (errors[k] && (tried || conflicts.length > 0 || errors[k].startsWith('End must')) ? errors[k] : undefined);
  const shown = [...new Set([...Object.keys(errors), ...Object.keys(srv)])].filter((k) => live(k));
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setSrv((x) => ({ ...x, [k]: undefined })); setBanner(null); };
  const room = rooms.find((r) => r.id === form.roomId);
  const dayOptions = [...days, ...(form.day && !days.some((d) => d.value === form.day) ? [{ value: form.day, label: form.day }] : [])].map((d) => ({ value: d.value, label: d.label }));
  const accessGroups = [...new Set([...sessions.map((x) => x.accessGroup), form.accessGroup].filter(Boolean))];

  const persist = async (status) => {
    setTried(true);
    const hard = status === 'Published' ? errors : { title: errors.title, type: errors.type, day: errors.day, start: errors.start && !conflicts.length ? errors.start : undefined, end: errors.end && !conflicts.length ? errors.end : undefined };
    if (Object.values(hard).some(Boolean)) return;
    setBusy(status); setBanner(null);
    let savedId = form.id;
    try {
      const res = await agendaApi.saveSession({ ...form, capacity: form.capacity === '' ? null : Number(form.capacity) }, { publish: status === 'Published' });
      savedId = res.id;
      toast.success(status === 'Published' ? `“${form.title}” published` : form.status === 'Published' ? 'Changes saved' : 'Draft saved');
      if (isNew || status === 'Published') nav('/agenda/sessions'); else reload();
    } catch (err) {
      const f = fieldErrors(err);
      const mapped = Object.fromEntries(Object.entries(f).map(([k, m]) => [FIELD[k] || k, m]));
      setSrv(mapped);
      if (err.status === 403) setBanner({ title: 'No permission', text: 'Your role is not allowed to change or publish sessions.' });
      else if (err.code === 'SESSION_VALIDATION_FAILED') setBanner({ title: 'Resolve the schedule conflicts first', text: (err.details?.errors || []).map((x) => `${x.message}: “${x.title?.en || x.title?.ar || ''}”`).join(' · ') || err.message });
      else if (!Object.keys(f).length) setBanner({ title: err.status >= 500 || !err.status ? 'Could not save' : 'Not saved', text: err.message });
      if (!isNew && savedId && status === 'Published' && err.code === 'SESSION_VALIDATION_FAILED') reload(); // the edits were saved as a draft change
    } finally { setBusy(null); }
  };

  const title = form.title || 'New session';
  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Agenda & Sessions', to: '/agenda/sessions' }, { label: isNew ? 'New session' : title }, { label: isNew ? 'Create' : 'Edit' }]}
        title={isNew ? 'New session' : 'Edit session'}
        subtitle={isNew ? 'Draft · not saved yet' : `${form.status} · v${form.version} · updated ${timeAgo(form.updatedAt)}${form.saved ? ` · ${form.saved} attendee${form.saved === 1 ? ' has' : 's have'} saved this session` : ''}`}
        actions={<>{!isNew && <Badge tone={form.status === 'Published' ? 'success' : form.status === 'Cancelled' ? 'warning' : 'neutral'} dot>{form.status}</Badge>}{!isNew && <Button variant="danger" onClick={() => setDel(true)}>Delete session</Button>}</>} />

      {cancelled && <Banner tone="warning" icon="warn" title="This session is cancelled">A cancelled session can’t be edited.</Banner>}
      {banner && <Banner tone="error" icon="warn" title={banner.title}>{banner.text}</Banner>}
      {conflicts.length > 0 && (
        <Banner tone="error" icon="warn" title="This session overlaps another in the same room">
          {room ? roomLabel(room) : 'This room'} is already used by “{conflicts[0].title}” ({conflicts[0].start}–{conflicts[0].end}). Change the room or the time to publish this session.
        </Banner>
      )}

      <div className={s.layout}>
        <div className={s.main}>
          <Card title="Basics" subtitle="Arabic and English (EV-004)">
            <div className={s.grid2}>
              <Field label="Title (English)" required error={live('title')}>{(p) => <Input {...p} invalid={!!live('title')} value={form.title} onChange={set('title')} />}</Field>
              <Field label="Title (Arabic)">{(p) => <Input {...p} dir="rtl" lang="ar" value={form.titleAr} onChange={set('titleAr')} />}</Field>
              <Field label="Session type" required error={live('type')}>{(p) => <Select {...p} invalid={!!live('type')} value={form.typeId} onChange={set('typeId')} placeholder="Choose type" options={types.map((t) => ({ value: t.id, label: t.name }))} />}</Field>
              <Field label="Track" error={live('trackId')}>{(p) => <Select {...p} value={form.trackId} onChange={set('trackId')} placeholder="Choose track" options={tracks.map((t) => ({ value: t.id, label: t.name }))} />}</Field>
            </div>
          </Card>
          <Card title="Schedule & room" subtitle={`Times in ${data.overview.timezone} · AG-001`}>
            <div className={s.grid2}>
              <Field label="Day" error={live('day')}>{(p) => <Select {...p} invalid={!!live('day')} value={form.day} onChange={set('day')} placeholder="Choose day" options={dayOptions} />}</Field>
              <Field label="Room" required error={live('roomId')}>{(p) => <Select {...p} invalid={!!live('roomId')} value={form.roomId} onChange={set('roomId')} placeholder="Choose room" options={rooms.map((r) => ({ value: r.id, label: roomLabel(r) }))} />}</Field>
              <Field label="Start time" required error={live('start')}>{(p) => <Input {...p} type="time" invalid={!!live('start')} value={form.start} onChange={set('start')} />}</Field>
              <Field label="End time" required error={live('end')}>{(p) => <Input {...p} type="time" invalid={!!live('end')} value={form.end} onChange={set('end')} />}</Field>
            </div>
          </Card>
          <SpeakersCard speakers={form.speakerList} error={srv.speakers} onChange={(speakerList) => { setForm((f) => ({ ...f, speakerList })); setSrv((x) => ({ ...x, speakers: undefined })); }} />
        </div>
        <div className={s.side}>
          <Card title="Capacity & access" subtitle="Checked on server (TK-003)">
            <div className={s.stack}>
              <Field label="Capacity" hint="Leave empty for unlimited" error={live('capacity')}>{(p) => <Input {...p} type="number" min="0" invalid={!!live('capacity')} value={form.capacity} onChange={set('capacity')} />}</Field>
              <Field label="Booking rule" hint="Empty = the session type’s default">{(p) => <Select {...p} value={form.bookingRule || ''} onChange={set('bookingRule')} placeholder="Type default" options={BOOKING_RULES} />}</Field>
              <Field label="Access group" hint="Pass access rules are defined per group">{(p) => <Select {...p} value={form.accessGroup} onChange={set('accessGroup')} placeholder="None (by track / type)" options={accessGroups.map((g) => ({ value: g, label: accessLabel(g) }))} />}</Field>
            </div>
          </Card>
          {!isNew && (
            <Card title="Rule changes" subtitle="Logged to audit (AG-006)">
              {changes.data && changes.data.length === 0 ? <p>No rule changes yet.</p> : (
                <ul className={s.log}>
                  {(changes.data || []).map((c) => <li key={c.id}><Icon name="clock" size={16} /><span>{c.summary} · {c.actor || 'System'} · {timeAgo(c.at)}</span></li>)}
                </ul>
              )}
            </Card>
          )}
        </div>
      </div>

      <div className={s.footer}>
        <span className={shown.length ? s.errs : s.ok}>
          {shown.length ? <><Icon name="warn" size={16} />{shown.length} error{shown.length > 1 ? 's' : ''} · Publish is disabled</> : 'No validation errors'}
        </span>
        <div className={s.btns}>
          <Button onClick={() => nav(-1)}>Cancel</Button>
          <Button disabled={cancelled || !!busy} loading={busy === 'Draft'} onClick={() => persist('Draft')}>{form.status === 'Published' ? 'Save changes' : 'Save draft'}</Button>
          <Button variant="primary" disabled={shown.length > 0 || cancelled || form.status === 'Published' || !!busy} loading={busy === 'Published'} onClick={() => persist('Published')}>{form.status === 'Published' ? 'Published' : 'Publish session'}</Button>
        </div>
      </div>
      <DeleteSessionDialog session={del ? form : null} onClose={() => setDel(false)} onDeleted={() => nav('/agenda/sessions')} />
    </>
  );
}

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@/lib/router';
import { Badge, Banner, Button, Card, Checkbox, Field, Icon, Input, Radio, Select, Textarea, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { notificationsApi } from './api';
import ScheduleDialog from './components/ScheduleDialog';
import s from './notifications.module.css';

const SEGMENTS = [{ value: '', label: 'All attendees' }, { value: 'marketing_consent', label: 'Marketing consent' }, { value: 'networking_consent', label: 'Networking consent' }];
// backend 422 field (title.ar, body.en, channels, scheduledAt) -> form field
const FIELD = { 'title.en': 'titleEn', 'title.ar': 'titleAr', 'body.en': 'bodyEn', 'body.ar': 'bodyAr', channels: 'channels', scheduledAt: 'when' };

function validate(v) {
  const e = {};
  if (!v.titleEn.trim()) e.titleEn = 'English title is required.';
  if (!v.titleAr.trim()) e.titleAr = 'Arabic title missing — add it before sending (EV-004).';
  if (!v.bodyEn.trim()) e.bodyEn = 'English message is required.';
  if (!v.bodyAr.trim()) e.bodyAr = 'Arabic message is required.';
  if (!v.push && !v.email) e.channels = 'Choose at least one channel.';
  if (v.timing === 'later' && !v.when) e.when = 'Pick when to send, or choose “Send now”.';
  return e;
}

/** NT-02 Compose message (validation) + NT-02a Schedule message dialog. */
export default function ComposePage() {
  const { event } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const [v, setV] = useState({
    passTypeId: '', segment: '', operational: false,
    push: true, email: true,
    titleEn: '', titleAr: '', bodyEn: '', bodyAr: '',
    timing: 'now', when: '',
  });
  const [showErrors, setShowErrors] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState({});
  const [failure, setFailure] = useState(null);
  const [passes, setPasses] = useState([]);
  const [preview, setPreview] = useState(null);
  const draftId = useRef(null);
  const localErrors = useMemo(() => validate(v), [v]);
  const errors = Object.fromEntries(Object.entries({ ...localErrors, ...serverErrors }).filter(([, m]) => m));
  const count = Object.keys(errors).length;
  const shown = showErrors ? errors : {};
  const set = (k) => (e) => { setServerErrors((x) => (x[k] ? { ...x, [k]: undefined } : x)); setV({ ...v, [k]: e.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e }); };
  const channels = [v.push && 'push', v.email && 'email'].filter(Boolean);

  useEffect(() => { notificationsApi.passes(event.id).then(setPasses).catch(() => setPasses([])); }, [event.id]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      notificationsApi.preview(event.id, { ...v, channels }).then((r) => live && setPreview(r)).catch(() => live && setPreview(null));
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.id, v.passTypeId, v.segment, v.operational, v.push, v.email]);
  const recipients = preview ? preview.willReceive : 0;

  const submit = async (mode, when) => {
    setShowErrors(true);
    setFailure(null);
    const blocking = Object.keys(localErrors).filter((k) => !(k === 'when' && mode === 'schedule' && when));
    if (mode !== 'draft' && blocking.length) return false;
    if (mode === 'draft' && !v.titleEn.trim() && !v.titleAr.trim()) { setServerErrors({ titleEn: 'Add a title before saving a draft.' }); return false; }
    setBusy(true);
    try {
      const r = await notificationsApi.create(event.id, { ...v, channels, recipients }, mode, when, draftId.current);
      toast.success({ draft: 'Draft saved', send: `Message sent to ${r.recipients ?? recipients} recipients`, schedule: `Message scheduled for ${new Date(when).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` }[mode]);
      navigate(r.id && mode !== 'draft' ? `/notifications/${r.id}` : '/notifications');
      return true;
    } catch (err) {
      if (err.draftId) draftId.current = err.draftId;
      const fields = {};
      (err.status === 422 && Array.isArray(err.details) ? err.details : []).forEach((d) => { const k = FIELD[d.field]; if (k && !fields[k]) fields[k] = d.message || 'Invalid value.'; });
      setServerErrors(fields);
      setFailure(err.status === 403 ? 'You do not have permission to send messages.' : Object.keys(fields).length ? null : err.message);
      return false;
    } finally { setBusy(false); }
  };
  const schedule = (date) => submit('schedule', date);
  const openSchedule = () => { setShowErrors(true); if (Object.keys(localErrors).filter((k) => k !== 'when').length) return; setScheduling(true); };

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Notifications', to: '/notifications' }, { label: 'Compose' }]} title="Compose message"
        subtitle="Draft · recipients are counted after consent filters" actions={<Badge tone="neutral" dot>Draft</Badge>} />
      {failure && <Banner tone="error" title="Message not sent">{failure}</Banner>}
      {showErrors && count > 0 && (
        <Banner tone="error" title={`Fix ${count} ${count === 1 ? 'error' : 'errors'} before sending`}>{Object.values(errors).join(' ')}</Banner>
      )}
      <div className={s.layout}>
        <div className={s.col}>
          <Card title="Audience" subtitle="OP-002 · consented segments only">
            <div className={s.fields}>
              <Field label="Pass type">{(p) => <Select {...p} value={v.passTypeId} onChange={set('passTypeId')} options={[{ value: '', label: 'All pass types' }, ...passes.map((x) => ({ value: x.id, label: x.name }))]} />}</Field>
              <Field label="Segment">{(p) => <Select {...p} value={v.segment} onChange={set('segment')} options={SEGMENTS} />}</Field>
            </div>
            <div className={s.mt}><Checkbox label="Operational message (also reaches attendees without marketing consent)" checked={v.operational} onChange={set('operational')} /></div>
          </Card>
          <Card title="Channels" subtitle="OP-001">
            <div className={s.inline}>
              <Checkbox label="Push notification" checked={v.push} onChange={set('push')} />
              <Checkbox label="Email" checked={v.email} onChange={set('email')} />
            </div>
            {shown.channels && <p role="alert" style={{ marginTop: 10, fontSize: 12, fontWeight: 500, color: 'var(--error-700)' }}>{shown.channels}</p>}
          </Card>
          <Card title="Content" subtitle="Arabic and English (EV-004)">
            <div className={s.fields}>
              <Field label="Title (English)" required error={shown.titleEn}>{(p) => <Input {...p} invalid={!!shown.titleEn} value={v.titleEn} onChange={set('titleEn')} />}</Field>
              <Field label="Title (Arabic)" required error={shown.titleAr}>{(p) => <Input {...p} className={s.rtl} dir="rtl" invalid={!!shown.titleAr} value={v.titleAr} onChange={set('titleAr')} placeholder="العنوان" />}</Field>
              <Field label="Message (English)" required error={shown.bodyEn}>{(p) => <Textarea {...p} rows={4} invalid={!!shown.bodyEn} value={v.bodyEn} onChange={set('bodyEn')} />}</Field>
              <Field label="Message (Arabic)" required error={shown.bodyAr}>{(p) => <Textarea {...p} className={s.rtl} dir="rtl" rows={4} invalid={!!shown.bodyAr} value={v.bodyAr} onChange={set('bodyAr')} />}</Field>
            </div>
          </Card>
          <Card title="Timing" subtitle="OP-003">
            <div className={s.inline}>
              <Radio name="timing" label="Send now" checked={v.timing === 'now'} onChange={() => setV({ ...v, timing: 'now' })} />
              <Radio name="timing" label="Schedule for later" checked={v.timing === 'later'} onChange={() => setV({ ...v, timing: 'later' })} />
            </div>
            <Field className={s.mt} label="Send at" error={shown.when} hint={v.timing === 'now' ? 'Sends as soon as you confirm.' : undefined}>
              {(p) => <Input {...p} type="datetime-local" disabled={v.timing === 'now'} invalid={!!shown.when} value={v.when} onChange={set('when')} />}
            </Field>
          </Card>
        </div>

        <div className={s.col}>
          <Card title="Recipients" subtitle="After consent & duplicate filters">
            <ul className={s.sum}>
              <li><span>Matching pass / segment</span><b>{preview ? preview.matching : '—'}</b></li>
              <li><span>Without consent / opt-in</span><b>{preview ? `−${preview.withoutConsent}` : '—'}</b></li>
              <li><span>Duplicates removed</span><b>{preview ? `−${preview.duplicatesRemoved}` : '—'}</b></li>
              <li className={s.total}><span>Will receive</span><b>{preview ? recipients : '—'}</b></li>
            </ul>
          </Card>
          <Card title="Delivery rules" subtitle="OP-003 · always on">
            <ul className={s.rules}>
              {['Queue retries on failure', 'Duplicate suppression', 'Rate limits per channel', 'Delivery state tracked per recipient'].map((t) => (
                <li key={t}><Icon name="check" size={16} className="tick" />{t}</li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      <div className={s.bar}>
        <p className={`${s.barMsg} ${count ? s.err : ''}`} role={count ? 'alert' : undefined}>
          <Icon name={count ? 'warn' : 'check'} size={16} />
          {count ? `${count} ${count === 1 ? 'error' : 'errors'} · ${Object.values(errors)[0].replace(/ — .*$/, '').replace(/\.$/, '')}` : 'Ready to send'}
        </p>
        <div className={s.barBtns}>
          <Button to="/notifications">Cancel</Button>
          <Button onClick={() => submit('draft')} loading={busy}>Save draft</Button>
          <Button onClick={openSchedule}>Schedule…</Button>
          <Button variant="primary" loading={busy} onClick={() => submit(v.timing === 'later' ? 'schedule' : 'send', v.when)}>{v.timing === 'later' ? 'Schedule' : 'Send now'}</Button>
        </div>
      </div>
      <ScheduleDialog open={scheduling} recipients={recipients} onClose={() => setScheduling(false)} onConfirm={async (d) => { const ok = await schedule(d); if (!ok) setScheduling(false); }} />
    </>
  );
}

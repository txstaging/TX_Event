'use client';

import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from '@/lib/router';
import { Banner, Button, Card, EmptyState, EventStatusBadge, Icon, Skeleton, Tabs, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { errorText, fieldErrors } from '@/lib/formErrors';
import { eventsApi, toFormValues } from './api';
import { EVENT_FIELD_MAP } from './constants';
import { validateBasics, validateLocalization } from './utils';
import { BasicsFields, LocalizationFields } from './components/FormFields';
import FormFooter from './components/FormFooter';
import { DiscardDialog } from './components/Dialogs';
import s from './EventFormPage.module.css';

const TABS = [
  { value: 'basics', label: 'Basics' }, { value: 'venues', label: 'Venues, floors & zones' }, { value: 'tracks', label: 'Tracks' },
  { value: 'faq', label: 'FAQ & practical info' }, { value: 'loc', label: 'Localization & brand' }, { value: 'legal', label: 'Legal notices' },
];
const ELSEWHERE = {
  venues: ['Venues, floors & zones are managed in Agenda setup', '/agenda/setup'],
  tracks: ['Tracks are managed in Agenda setup', '/agenda/setup'],
  faq: ['FAQ & practical info is edited from the event’s content tools', '/news'],
};

/** EV-04 Edit event — Localization, currency & legal (+ discard dialog EV-04a). */
export default function EventEditPage() {
  const { eventId } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => eventsApi.get(eventId), [eventId]);
  const [initial, setInitial] = useState(null);
  const [v, setV] = useState(null);
  const [tab, setTab] = useState('loc');
  const [show, setShow] = useState(true);
  const [saving, setSaving] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [serverErr, setServerErr] = useState({});
  const [saveError, setSaveError] = useState('');
  useEffect(() => { if (data) { const f = toFormValues(data); setInitial(f); setV(f); } }, [data]);

  const clientErrors = useMemo(() => (v ? { ...validateBasics(v), ...validateLocalization(v) } : {}), [v]);
  const errors = { ...clientErrors, ...serverErr };
  const dirty = !!v && JSON.stringify(v) !== JSON.stringify(initial);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (error) return <EmptyState tone="error" icon="shield" title="Could not load the event" text={errorText(error)} action={error.status === 403 || error.status === 404 ? <Button to="/events">Back to events</Button> : <Button onClick={reload}>Try again</Button>} />;
  if (loading || !v) return <div className="stack"><Skeleton height={40} width="40%" /><Skeleton height={300} /><Skeleton height={300} /></div>;

  const set = (k, val) => { setV((o) => ({ ...o, [k]: val })); setServerErr({}); setSaveError(''); };
  const published = data.status !== 'Draft';
  const canEdit = (data.permissions || ['events.write']).includes('events.write') && data.status !== 'Archived';
  const count = Object.keys(errors).length;
  const back = `/events/${eventId}`;
  const save = async (message) => {
    setShow(true);
    if (count) { toast.error(`Fix ${count} ${count === 1 ? 'issue' : 'issues'} before saving`); return; }
    setSaving(true); setSaveError('');
    try {
      await eventsApi.update(eventId, v, data);
      toast.success(dirty ? message : 'No changes to save');
      navigate(back);
    } catch (err) {
      const fe = fieldErrors(err, EVENT_FIELD_MAP);
      if (err.code === 'SLUG_IN_USE') fe.slug = err.message;
      setServerErr(fe); setShow(true);
      if (!Object.keys(fe).length) setSaveError(errorText(err));
      if (Object.keys(fe).some((k) => ['nameEn', 'nameAr', 'type', 'startDate', 'endDate', 'timezone', 'slug', 'shortEn'].includes(k))) setTab('basics');
      toast.error(err.status === 403 ? 'You do not have permission to edit this event' : err.status === 409 ? err.message : 'Could not save the event');
    } finally { setSaving(false); }
  };
  const leave = () => (dirty ? setDiscard(true) : navigate(back));
  const sub = published
    ? `${data.status} · only the schedule and speakers can change; attendees are emailed about each change.`
    : 'Draft · everything can be changed until the event is published.';
  const elsewhere = ELSEWHERE[tab];

  return (
    <div className="stack">
      <PageHeader
        breadcrumb={[{ label: 'Events', to: '/events' }, { label: data.name, to: back }, { label: 'Edit' }]}
        title="Edit event" subtitle={sub}
        actions={<EventStatusBadge status={data.status} />} />
      {!canEdit && <Banner tone="warning" icon="alert" title="Read-only">{data.status === 'Archived' ? 'Archived events cannot be edited.' : 'You do not have permission to edit this event.'}</Banner>}
      {saveError && <Banner tone="error" icon="alert" title="Could not save">{saveError}</Banner>}
      <Tabs items={TABS} value={tab} onChange={setTab} />
      {show && count > 0 && (
        <Banner tone="error" icon="alert" title={`Fix ${count} ${count === 1 ? 'issue' : 'issues'} before saving`}>{Object.values(errors).join(' · ')}</Banner>
      )}
      <div className={`${s.layout} ${s.wide}`}>
        <div className={s.main}>
          {tab === 'basics' && <BasicsFields v={v} set={set} errors={errors} show={show} locked={published} />}
          {(tab === 'loc' || tab === 'legal') && <LocalizationFields v={v} set={set} errors={errors} show={show} locked={published || !canEdit} />}
          {elsewhere && <EmptyState icon="cal" title={elsewhere[0]} action={<Button to={elsewhere[1]}>Open</Button>} />}
        </div>
        <aside className={s.side}>
          <Card title="Brand assets" subtitle="Used in attendee app, web and emails">
            <ul className={s.assets}>
              <li><small>Event logo</small><b>{data.logoUrl || 'Not uploaded · 640 px'}</b></li>
              <li><small>Cover image</small><b>{data.coverImageUrl || 'Not uploaded · 16:9 · min 1920 px'}</b></li>
              <li><small>App icon (optional)</small><b>{data.appIconUrl || 'Not uploaded · 1024 px square'}</b></li>
            </ul>
          </Card>
          <Card title="Version" subtitle="EV-006">
            <ul className={s.versions}>
              {(data.versions || []).slice(0, 4).map((vr) => (
                <li key={vr.v}><Icon name="clock" size={16} />{vr.status ? `Published ${vr.v}` : vr.v} · {vr.by}</li>
              ))}
            </ul>
          </Card>
        </aside>
      </div>
      <FormFooter icon="alert" note={published ? 'Saving a schedule or speaker change emails all attendees' : 'Changes are saved to the draft version'}>
        <Button onClick={leave}>Discard</Button>
        {!published && <Button loading={saving} disabled={!canEdit} onClick={() => save('Draft saved')}>Save draft</Button>}
        <Button variant="primary" loading={saving} disabled={!canEdit} onClick={() => save('Changes saved')}>Save changes</Button>
      </FormFooter>
      <DiscardDialog open={discard} onClose={() => setDiscard(false)} onConfirm={() => navigate(back)} />
    </div>
  );
}

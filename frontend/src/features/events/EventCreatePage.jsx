'use client';

import { useMemo, useState } from 'react';
import { useNavigate } from '@/lib/router';
import { Banner, Button, Card, EventStatusBadge, Icon, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { errorText, fieldErrors } from '@/lib/formErrors';
import { emptyFormValues, eventsApi } from './api';
import { CREATE_STEPS, EVENT_FIELD_MAP, currencyLabel, typeLabel, tzLabel } from './constants';
import { validateBasics, validateLocalization, validateVenue, formatRange } from './utils';
import { WizardStepper } from './components/Steppers';
import { BasicsFields, LocalizationFields, VenueFields } from './components/FormFields';
import FormFooter from './components/FormFooter';
import { DiscardDialog } from './components/Dialogs';
import s from './EventFormPage.module.css';

const VALIDATORS = [validateBasics, validateVenue, validateLocalization];

/** EV-03 Create event — 4-step wizard (Step 1 Basics as drawn). */
export default function EventCreatePage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [v, setV] = useState(emptyFormValues);
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [serverErr, setServerErr] = useState({});
  const [saveError, setSaveError] = useState('');
  const set = (k, val) => { setV((o) => ({ ...o, [k]: val })); setServerErr({}); setSaveError(''); };
  const errors = useMemo(() => ({ ...(VALIDATORS[step] ? VALIDATORS[step](v) : {}), ...serverErr }), [step, v, serverErr]);
  const count = Object.keys(errors).length;
  const dirty = JSON.stringify(v) !== JSON.stringify(emptyFormValues());
  const last = step === CREATE_STEPS.length - 1;

  const save = async (message) => {
    const all = { ...validateBasics(v) };
    if (all.nameEn || all.startDate || all.endDate) { setStep(0); setShow(true); toast.error('Add at least the English name and the dates to save a draft'); return; }
    setSaving(true); setSaveError('');
    try {
      const created = await eventsApi.create(v);
      toast.success(message);
      if (created.problems?.length) toast.info(`Created, but could not add: ${created.problems.join(', ')}`);
      navigate(`/events/${created.id}`);
    } catch (err) {
      const fe = fieldErrors(err, EVENT_FIELD_MAP);
      if (err.code === 'SLUG_IN_USE') fe.slug = err.message;
      setServerErr(fe); setShow(true); setSaving(false);
      if (Object.keys(fe).length) setStep(['termsEn', 'termsAr', 'privacyEn', 'privacyAr', 'currency'].some((k) => fe[k]) && !Object.keys(fe).some((k) => ['nameEn', 'nameAr', 'type', 'startDate', 'endDate', 'timezone', 'slug', 'shortEn', 'shortAr'].includes(k)) ? 2 : 0);
      else setSaveError(errorText(err));
      toast.error(err.status === 403 ? 'Only an organizer owner can create events' : 'Could not create the event');
    }
  };
  const next = () => {
    setShow(true);
    if (count) return;
    if (last) { save(`“${v.nameEn}” created as Draft`); return; }
    setStep(step + 1); setShow(false); window.scrollTo({ top: 0 });
  };
  const back = () => { setStep(step - 1); setShow(false); };
  const cancel = () => (dirty ? setLeaving(true) : navigate('/events'));

  return (
    <div className="stack">
      <PageHeader breadcrumb={[{ label: 'Events', to: '/events' }, { label: 'Create event' }]} title="Create event" subtitle="New events are saved as Draft. Nothing is visible to attendees until the event is published." />
      <WizardStepper steps={CREATE_STEPS} current={step} />
      {saveError && <Banner tone="error" icon="alert" title="Could not create the event">{saveError}</Banner>}
      {show && count > 0 && (
        <Banner tone="error" icon="alert" title={`Fix ${count} ${count === 1 ? 'issue' : 'issues'} before continuing`}>
          {Object.values(errors).join(' · ')}
        </Banner>
      )}
      <div className={s.layout}>
        <div className={s.main}>
          {step === 0 && <BasicsFields v={v} set={set} errors={errors} show={show} />}
          {step === 1 && <VenueFields v={v} set={set} errors={errors} show={show} />}
          {step === 2 && <LocalizationFields v={v} set={set} errors={errors} show={show} />}
          {step === 3 && (
            <Card title="Review & create" subtitle="Check the details before creating the draft">
              <dl className={s.review}>
                {[['Name (English)', v.nameEn], ['Name (Arabic)', v.nameAr || '—'], ['Event type', typeLabel(v.type)], ['Dates', formatRange(v.startDate, v.endDate)], ['Time zone', tzLabel(v.timezone)],
                  ['Main venue', `${v.venueName} · ${v.city}`], ['Languages', `${v.contentLanguages} · fallback ${v.fallback === 'none' ? 'none' : v.fallback === 'ar-en' ? 'Arabic → English' : 'English → Arabic'}`], ['Currency', currencyLabel(v.currency)]].map(([k, val]) => (
                  <div key={k}><dt>{k}</dt><dd>{val}</dd></div>
                ))}
              </dl>
            </Card>
          )}
        </div>
        <aside className={s.side}>
          <Card title="Status"><div className={s.statusRow}><EventStatusBadge status="Draft" /><span>Saved as Draft on create</span></div></Card>
          <Card title="Before you publish" subtitle="What the system checks">
            <ul className={s.checks}>
              {['Dates must be valid and in the event time zone.', 'Every pass type needs complete rights (venue, day, zone, session).', 'Content can be previewed as each pass before publishing.', 'You can save a draft at any step.'].map((t) => (
                <li key={t}><Icon name="info" size={16} />{t}</li>
              ))}
            </ul>
          </Card>
        </aside>
      </div>
      <FormFooter note="Draft not saved yet">
        <Button onClick={cancel}>Cancel</Button>
        {step > 0 && <Button onClick={back}>Back</Button>}
        <Button loading={saving} onClick={() => save('Draft saved')}>Save draft</Button>
        <Button variant="primary" loading={saving} onClick={next} iconEnd={last ? undefined : undefined}>{last ? 'Create event' : `Continue to Step ${step + 2} →`}</Button>
      </FormFooter>
      <DiscardDialog open={leaving} onClose={() => setLeaving(false)} onConfirm={() => navigate('/events')} />
    </div>
  );
}

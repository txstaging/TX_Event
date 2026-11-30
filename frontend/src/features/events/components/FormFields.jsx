'use client';

import { Card, Field, Input, Select, Textarea } from '@/components/ui';
import { CITIES, CONTENT_LANGUAGES, CURRENCIES, DATE_FORMATS, EVENT_TYPES, FALLBACKS, TIME_ZONES } from '../constants';
import s from './FormFields.module.css';

const setter = (set, key) => (e) => set(key, e.target.value);

/** Event identity + dates & time zone (EV-03 step 1). `show` = whether to display validation errors. */
export function BasicsFields({ v, set, errors, show, locked, slugBase = 'events.transformix.com/' }) {
  const err = (k) => (show ? errors[k] : undefined);
  return (
    <>
      <Card title="Event identity" subtitle="Bilingual content — set a fallback if one language is missing (EV-004)">
        <div className={s.stack}>
          <div className={s.row}>
            <Field label="Event name (English)" required error={err('nameEn')} hint="Shown in the app and on the web">
              {(p) => <Input {...p} disabled={locked} invalid={!!err('nameEn')} value={v.nameEn} onChange={setter(set, 'nameEn')} />}
            </Field>
            <Field label="Event name (Arabic)" required error={err('nameAr')}>
              {(p) => <Input {...p} disabled={locked} dir="rtl" invalid={!!err('nameAr')} value={v.nameAr} onChange={setter(set, 'nameAr')} placeholder="—" />}
            </Field>
          </div>
          <div className={s.row}>
            <Field label="Event type" required error={err('type')} hint="Conference, summit, exhibition, workshop, competition, investor meetings">
              {(p) => <Select {...p} disabled={locked} invalid={!!err('type')} value={v.type} onChange={setter(set, 'type')} options={EVENT_TYPES} placeholder="Select a type" />}
            </Field>
            <Field label="Organization" hint="Set by your account">
              {(p) => <Input {...p} value={v.org} disabled readOnly />}
            </Field>
          </div>
          <div className={s.row}>
            <Field label="Short description (English)" error={err('shortEn')} hint={`Max 160 characters · ${v.shortEn.length} / 160`}>
              {(p) => <Input {...p} invalid={!!err('shortEn')} maxLength={200} value={v.shortEn} onChange={setter(set, 'shortEn')} placeholder="One or two lines for listings" />}
            </Field>
            <Field label="الوصف المختصر (عربي)" hint="بحد أقصى ١٦٠ حرفًا">
              {(p) => <Input {...p} dir="rtl" value={v.shortAr} onChange={setter(set, 'shortAr')} placeholder="وصف قصير للقوائم" />}
            </Field>
          </div>
        </div>
      </Card>
      <Card title="Dates & time zone" subtitle="Stored in UTC, shown in event time zone">
        <div className={s.stack}>
          <div className={s.row}>
            <Field label="Start date" required error={err('startDate')} hint="Event time zone">
              {(p) => <Input {...p} disabled={locked} type="date" invalid={!!err('startDate')} value={v.startDate} onChange={setter(set, 'startDate')} />}
            </Field>
            <Field label="End date" required error={err('endDate')}>
              {(p) => <Input {...p} disabled={locked} type="date" invalid={!!err('endDate')} value={v.endDate} onChange={setter(set, 'endDate')} />}
            </Field>
          </div>
          <div className={s.row}>
            <Field label="Time zone" required error={err('timezone')} hint="Stored in UTC">
              {(p) => <Select {...p} disabled={locked} invalid={!!err('timezone')} value={v.timezone} onChange={setter(set, 'timezone')} options={TIME_ZONES} />}
            </Field>
            <Field label="Daily hours" hint="Shown on the agenda">
              {(p) => <Input {...p} value={v.hours} onChange={setter(set, 'hours')} />}
            </Field>
          </div>
          <Field label="Event URL slug" error={err('slug')} hint={`${slugBase}${v.slug || 'your-event'}`}>
            {(p) => <Input {...p} disabled={locked} invalid={!!err('slug')} value={v.slug} onChange={setter(set, 'slug')} placeholder="future-founders-summit-2026" />}
          </Field>
        </div>
      </Card>
    </>
  );
}

/** Step 2 of the create flow: main venue, floors and tracks. */
export function VenueFields({ v, set, errors, show }) {
  const err = (k) => (show ? errors[k] : undefined);
  return (
    <Card title="Venue, zones & tracks" subtitle="EV-001 · you can add more venues, rooms and tracks after creating the event">
      <div className={s.stack}>
        <div className={s.row}>
          <Field label="Main venue" required error={err('venueName')} hint="Where most sessions take place">
            {(p) => <Input {...p} invalid={!!err('venueName')} value={v.venueName} onChange={setter(set, 'venueName')} placeholder="Cairo Int’l Convention Center" />}
          </Field>
          <Field label="City" required error={err('city')}>
            {(p) => <Select {...p} invalid={!!err('city')} value={v.city} onChange={setter(set, 'city')} options={CITIES} placeholder="Select a city" />}
          </Field>
        </div>
        <div className={s.row}>
          <Field label="Floors" hint="Used for wayfinding in the attendee app">
            {(p) => <Input {...p} type="number" min="1" value={v.floors} onChange={setter(set, 'floors')} />}
          </Field>
          <span />
        </div>
        <Field label="Tracks" hint="Comma-separated, e.g. Startups, Investors, Product">
          {(p) => <Textarea {...p} rows={3} value={v.tracks} onChange={setter(set, 'tracks')} />}
        </Field>
      </div>
    </Card>
  );
}

/** Languages, currency/time/format and legal notices (EV-04, also step 3 of the create flow). */
export function LocalizationFields({ v, set, errors, show, locked }) {
  const err = (k) => (show ? errors[k] : undefined);
  return (
    <>
      <Card title="Languages" subtitle="Arabic and English content with explicit fallback (EV-004)">
        <div className={s.stack}>
          <div className={s.row}>
            <Field label="Content languages" required hint="Admin interface stays English">
              {(p) => <Select {...p} value={v.contentLanguages} onChange={setter(set, 'contentLanguages')} options={CONTENT_LANGUAGES} />}
            </Field>
            <Field label="Default language" hint="Locked after publishing">
              {(p) => <Input {...p} value="English" disabled readOnly />}
            </Field>
          </div>
          <Field label="Fallback when a translation is missing" required hint="Shown to attendees instead of a blank field">
            {(p) => <Select {...p} disabled={locked} value={v.fallback} onChange={setter(set, 'fallback')} options={FALLBACKS} />}
          </Field>
        </div>
      </Card>
      <Card title="Currency, time & format" subtitle="PL-004">
        <div className={s.stack}>
          <div className={s.row}>
            <Field label="Currency" hint={locked ? 'Can’t be changed after publishing' : 'Locked once the event is published'}>
              {(p) => (locked ? <Input {...p} value={v.currency} disabled readOnly /> : <Select {...p} value={v.currency} onChange={setter(set, 'currency')} options={CURRENCIES} />)}
            </Field>
            <Field label="Time zone" hint="Locked after publishing">
              {(p) => <Input {...p} value={v.timezone} disabled readOnly />}
            </Field>
          </div>
          <Field label="Date format" hint="Per language">
            {(p) => <Select {...p} value={v.dateFormat} onChange={setter(set, 'dateFormat')} options={DATE_FORMATS} />}
          </Field>
        </div>
      </Card>
      <Card title="Legal notices" subtitle="Per event, per language (PL-004)">
        <div className={s.stack}>
          <div className={s.row}>
            <Field label="Terms of participation (English)" required error={err('termsEn')} hint="Shown at registration">
              {(p) => <Input {...p} type="text" inputMode="url" invalid={!!err('termsEn')} value={v.termsEn} onChange={setter(set, 'termsEn')} />}
            </Field>
            <Field label="Terms of participation (Arabic)" required error={err('termsAr')} hint="Shown at registration">
              {(p) => <Input {...p} type="text" inputMode="url" invalid={!!err('termsAr')} value={v.termsAr} onChange={setter(set, 'termsAr')} />}
            </Field>
          </div>
          <div className={s.row}>
            <Field label="Privacy notice (English)" required error={err('privacyEn')} hint="Linked in app and emails">
              {(p) => <Input {...p} type="text" inputMode="url" invalid={!!err('privacyEn')} value={v.privacyEn} onChange={setter(set, 'privacyEn')} />}
            </Field>
            <Field label="Privacy notice (Arabic)" required error={err('privacyAr')} hint="Linked in app and emails">
              {(p) => <Input {...p} type="text" inputMode="url" invalid={!!err('privacyAr')} value={v.privacyAr} onChange={setter(set, 'privacyAr')} />}
            </Field>
          </div>
        </div>
      </Card>
    </>
  );
}

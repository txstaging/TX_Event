'use client';

import { useEffect, useState } from 'react';
import { useNavigate, useParams } from '@/lib/router';
import { Banner, Button, Card, EmptyState, Field, Icon, Input, Select, Skeleton, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { fieldErrors, isForbidden } from '@/lib/txAdapt';
import { PASS_STATUS_OPTIONS, commerceApi } from './api';
import { PassStatusBadge } from './components/shared';
import s from './commerce.module.css';
import e from './PassTypeEditPage.module.css';

const BLANK = {
  nameEn: '', nameAr: '', price: '', quota: '', description: '', status: 'draft', days: 'Day 1–3', zones: '', benefits: '', upgrade: '',
  meetingEligible: 'no', allowReentry: 'no',
};
const DAYS = ['Day 1', 'Day 2', 'Day 3', 'Day 1–2', 'Day 2–3', 'Day 1–3'];
const YES_NO = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
// Backend field name → form field (server-side 422s land under the matching input).
const SERVER_FIELD = { 'name.en': 'nameEn', 'name.ar': 'nameAr', name: 'nameEn', priceMinor: 'price', quota: 'quota', key: 'nameEn', days: 'days', status: 'status' };

function validate(v, committed) {
  const err = {};
  if (!v.nameEn.trim()) err.nameEn = 'Enter a pass name in English.';
  if (!v.nameAr.trim()) err.nameAr = 'Enter a pass name in Arabic.';
  if (v.price === '' || Number.isNaN(Number(v.price)) || Number(v.price) < 0) err.price = 'Enter a price of 0 or more (0 = free).';
  const quota = Number(v.quota);
  if (v.quota === '' || !Number.isInteger(quota) || quota < 1) err.quota = 'Enter a whole-number quota of at least 1.';
  else if (quota < committed) err.quota = `Quota can't be lower than the ${committed} already sold or held.`;
  return err;
}

/** TK-02 Edit pass type (validation) — also used for /passes/new. */
export default function PassTypeEditPage() {
  const { passTypeId } = useParams();
  const isNew = !passTypeId;
  const { data, loading, error, reload } = useAsync(() => (isNew ? Promise.resolve(null) : commerceApi.passType(passTypeId)), [passTypeId]);
  if (error && isForbidden(error)) return <EmptyState icon="shield" title="No access to pass types" text="Your role does not include ticket and pass data." action={<Button to="/passes">Back to pass types</Button>} />;
  if (error && error.status === 404) return <EmptyState icon="ticket" title="Pass type not found" text="It may have been removed." action={<Button to="/passes">Back to pass types</Button>} />;
  if (error) return <EmptyState tone="error" icon="shield" title="Could not load the pass type" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  if (loading) return <div className={s.page}><Skeleton height={80} /><Skeleton height={420} /></div>;
  if (!isNew && !data?.pass) return <EmptyState icon="ticket" title="Pass type not found" text="It may have been removed." action={<Button to="/passes">Back to pass types</Button>} />;
  return <PassForm key={passTypeId || 'new'} pass={data?.pass} detail={data?.detail} isNew={isNew} />;
}

function PassForm({ pass, detail, isNew }) {
  const navigate = useNavigate();
  const toast = useToast();
  const committed = (pass?.sold ?? 0) + (pass?.held ?? 0);
  const [v, setV] = useState(() => (isNew ? BLANK : {
    ...BLANK, nameEn: pass.name, price: typeof pass.price === 'number' ? String(pass.price / 100) : '0', quota: String(pass.quota ?? ''),
    zones: pass.zones === '–' ? '' : pass.zones, benefits: pass.benefits === '–' ? '' : pass.benefits, days: pass.days, ...detail,
  }));
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [server, setServer] = useState({});
  const [banner, setBanner] = useState('');
  const errors = { ...validate(v, committed), ...server };
  const count = Object.keys(errors).length;
  const show = (k) => (!isNew || submitted || touched[k]) && errors[k];
  const visibleCount = Object.keys(errors).filter(show).length;
  const disabled = visibleCount > 0 || saving;
  useEffect(() => { document.title = isNew ? 'New pass type' : `${v.nameEn || 'Pass'} pass`; }, [isNew, v.nameEn]);

  const set = (k) => (ev) => { setServer((x) => { const { [k]: _gone, ...rest } = x; return rest; }); setV((x) => ({ ...x, [k]: ev.target.value })); };
  const blur = (k) => () => setTouched((t) => ({ ...t, [k]: true }));
  const inp = (k, props = {}) => ({ value: v[k], onChange: set(k), onBlur: blur(k), invalid: Boolean(show(k)), ...props });
  const days = DAYS.includes(v.days) ? DAYS : [v.days, ...DAYS];

  const save = async (ev) => {
    ev.preventDefault();
    setSubmitted(true); setBanner('');
    if (count > 0) return;
    setSaving(true);
    try {
      await commerceApi.savePassType(v, isNew ? null : { id: pass.id, quota: pass.quota, raw: detail?.raw });
      toast.success(isNew ? 'Pass type created' : 'Pass type saved · rights changes are audited');
      navigate('/passes');
    } catch (ex) {
      const fe = fieldErrors(ex);
      const mapped = Object.fromEntries(Object.entries(fe).map(([k, msg]) => [SERVER_FIELD[k] || SERVER_FIELD[k.split('.')[0]] || k, msg]));
      if (ex.code === 'PASS_KEY_TAKEN') mapped.nameEn = 'A pass with this name already exists.';
      if (ex.code === 'QUOTA_BELOW_SOLD') mapped.quota = ex.message;
      if (isForbidden(ex)) setBanner(`You do not have permission to ${ex.message?.toLowerCase().includes('quota') ? 'change quotas (supervisor only)' : 'edit pass types'}.`);
      else if (Object.keys(mapped).length) { setServer(mapped); setBanner('Some fields need attention.'); }
      else setBanner(ex.message);
    } finally { setSaving(false); }
  };

  const title = isNew ? 'New pass type' : `${pass.name} pass`;
  const subtitle = isNew ? 'Define price, quota and what the pass can access · rights are re-checked on the server (TK-003)'
    : `${pass.status} · ${pass.sold} sold of ${pass.quota ?? 'unlimited'} · rights are re-checked on the server (TK-003)`;
  const history = detail?.history?.length ? detail.history : ['No changes yet'];

  return (
    <form className={s.page} onSubmit={save} noValidate>
      <PageHeader breadcrumb={[{ label: 'Tickets & Orders', to: '/passes' }, { label: 'Pass types', to: '/passes' }, { label: isNew ? 'New' : pass.name }]} title={title} subtitle={subtitle}
        actions={!isNew && <PassStatusBadge status={pass.status} />} />
      {banner && <Banner tone="error" title="Could not save">{banner}</Banner>}

      <div className="grid-main-side">
        <div className={s.page}>
          <Card title="Basics" subtitle="AR / EN (EV-004)">
            <div className={e.grid}>
              <Field label="Name (English)" required error={show('nameEn')}>{(p) => <Input {...p} {...inp('nameEn')} placeholder="e.g. Business" />}</Field>
              <Field label="Name (Arabic)" required error={show('nameAr')}>{(p) => <Input {...p} {...inp('nameAr')} dir="rtl" placeholder="الاسم بالعربية" />}</Field>
              <Field label="Price (EGP)" required error={show('price')} hint="0 = free">{(p) => <Input {...p} {...inp('price')} inputMode="decimal" placeholder="2400" />}</Field>
              <Field label="Quota" required error={show('quota')} hint={!isNew ? `${committed} already sold or held` : undefined}>{(p) => <Input {...p} {...inp('quota')} inputMode="numeric" placeholder="200" />}</Field>
              <Field label="Status" error={show('status')}>{(p) => <Select {...p} value={v.status} onChange={set('status')} options={PASS_STATUS_OPTIONS} />}</Field>
              <Field label="Public description" className={e.full}>{(p) => <Input {...p} {...inp('description')} placeholder="Shown on the pass page" />}</Field>
            </div>
          </Card>
          <Card title="Entitlements" subtitle="Venue · day · zone · session · benefit (TK-001)">
            <div className={e.grid}>
              <Field label="Days" error={show('days')}>{(p) => <Select {...p} value={v.days} onChange={set('days')} options={days} />}</Field>
              <Field label="Zones" hint="Edit zones in the entitlement matrix">{(p) => <Input {...p} value={v.zones || 'No zones yet'} readOnly />}</Field>
              <Field label="Benefits" hint="Comma separated">{(p) => <Input {...p} value={v.benefits} onChange={set('benefits')} placeholder="Meetings eligible" />}</Field>
              <Field label="Upgrade message">{(p) => <Input {...p} value={v.upgrade} onChange={set('upgrade')} placeholder="Shown for sessions this pass cannot enter" />}</Field>
              <Field label="1:1 meetings">{(p) => <Select {...p} value={v.meetingEligible} onChange={set('meetingEligible')} options={YES_NO} />}</Field>
              <Field label="Re-entry allowed">{(p) => <Select {...p} value={v.allowReentry} onChange={set('allowReentry')} options={YES_NO} />}</Field>
            </div>
          </Card>
        </div>

        <div className={s.page}>
          <Card title="What buyers see" subtitle="TK-009">
            <ul className={s.list}>
              {[v.days, v.zones || 'No zones yet', v.benefits || 'No benefits listed', v.meetingEligible === 'yes' ? 'Meetings eligible' : 'No 1:1 meetings', v.upgrade || 'No upgrade message'].map((t) => (
                <li key={t}><span><Icon name="eye" size={16} /></span>{t}</li>
              ))}
            </ul>
          </Card>
          <Card title="Change history" subtitle="Rights changes are audited">
            <ul className={s.list}>{history.map((t) => <li key={t}><span><Icon name="clock" size={16} /></span>{t}</li>)}</ul>
          </Card>
        </div>
      </div>

      <Card padded={false}>
        <div className={s.bar}>
          <span className={`${s.barMsg} ${visibleCount ? s.bad : ''}`} role={visibleCount ? 'alert' : undefined}>
            {visibleCount > 0 ? <><Icon name="warn" size={16} />{visibleCount} error{visibleCount > 1 ? 's' : ''} · Save is disabled</> : 'All changes are validated before saving'}
          </span>
          <div className={s.barBtns}>
            <Button type="button" onClick={() => navigate('/passes')}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={disabled} loading={saving}>Save pass type</Button>
          </div>
        </div>
      </Card>
    </form>
  );
}

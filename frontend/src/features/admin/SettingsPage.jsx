'use client';

import { useEffect, useState } from 'react';
import { Button, Card, EmptyState, Field, Icon, Input, Select, Skeleton, Tabs, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { errorText, fieldErrors } from '@/lib/formErrors';
import { adminApi } from './api';
const logoWhite = '/brand/logo-white.png';
const logoColor = '/brand/logo-color.png';
import s from './SettingsPage.module.css';

const SWATCHES = ['--primary-btn', '--navy-900', '--navy-800', '--teal-500', '--purple-600'];
const TABS = [{ value: 'org', label: 'Organization' }, { value: 'defaults', label: 'Event defaults' }];

/** ST-01 Settings — organization & event defaults. */
export default function SettingsPage() {
  const { data, loading, error, reload } = useAsync(() => adminApi.settings(), []);
  if (error) return error.status === 403 || error.status === 404
    ? <EmptyState icon="shield" title="No access to settings" text="Only the organizer owner can change the organization settings." />
    : <EmptyState tone="error" icon="x-circle" title="Couldn’t load settings" text={errorText(error)} action={<Button onClick={reload}>Try again</Button>} />;
  if (loading || !data) return <><PageHeader title="Settings" /><Skeleton height={420} /></>;
  return <SettingsForm initial={data} />;
}

function SettingsForm({ initial }) {
  const toast = useToast();
  const [tab, setTab] = useState('org');
  const [saved, setSaved] = useState(initial);
  const [f, setF] = useState(initial);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(f) !== JSON.stringify(saved);
  const opt = initial.options;
  const set = (k) => (e) => { setF((p) => ({ ...p, [k]: e.target.value })); setErrors((p) => ({ ...p, [k]: undefined })); };

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = async () => {
    const next = {};
    if (!f.nameEn.trim()) next.nameEn = 'Enter the organization name';
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      await adminApi.saveSettings(f);
      setSaved(f);
      toast.success('Settings saved');
    } catch (err) {
      const fe = fieldErrors(err, { name: 'nameEn' });
      setErrors(fe);
      toast.error(err.status === 403 || err.status === 404 ? 'Only the organizer owner can change settings' : Object.keys(fe).length ? 'Fix the highlighted fields' : errorText(err));
    } finally { setBusy(false); }
  };
  const discard = () => { setF(saved); setErrors({}); };

  const defaults = (
    <Card title="Defaults for new events" subtitle="PL-004">
      <div className={s.grid}>
        <Field label="Default languages" hint="Arabic first in the app">{(p) => <Select {...p} value={f.languages} onChange={set('languages')} options={opt.languages} />}</Field>
        <Field label="Default time zone" hint="Events can override">{(p) => <Select {...p} value={f.timezone} onChange={set('timezone')} options={opt.timezone} />}</Field>
        <Field label="Default currency" hint="Locked after first sale (Open decision)">{(p) => <Select {...p} value={f.currency} onChange={set('currency')} options={opt.currency} />}</Field>
      </div>
    </Card>
  );

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Insights & admin' }, { label: 'Settings' }]} title="Settings"
        subtitle="Organization profile and defaults for new events. Each event can override them (PL-004)." />
      <Tabs items={TABS} value={tab} onChange={setTab} />

      {tab === 'defaults' ? defaults : (
        <div className={s.layout}>
          <div className={s.col}>
            <Card title="Organization" subtitle="Tenant (PL-001) · provisioned by Platform admin">
              <div className={s.grid}>
                <Field label="Organization name" required hint="Shown on tickets and emails" error={errors.nameEn}>
                  {(p) => <Input {...p} invalid={!!errors.nameEn} value={f.nameEn} onChange={set('nameEn')} />}
                </Field>
                <Field label="اسم المؤسسة (عربي)" hint="يظهر في التطبيق العربي" className={s.rtl}>{(p) => <Input {...p} dir="rtl" value={f.nameAr} onChange={set('nameAr')} />}</Field>
              </div>
            </Card>
            {defaults}
          </div>

          <Card title="Brand assets" subtitle="Logo and colors" className={s.brand}>
            <div className={s.logos}>
              <div className={s.logoLight}><span className={s.logoBox}><span className={s.logoInner}><img src={logoColor} alt="TX EVENTS logo, colour" /></span></span></div>
              <div className={s.logoDark}><img src={logoWhite} alt="TX EVENTS logo, white" /></div>
            </div>
            <ul className={s.swatches} aria-label="Brand colors">
              {SWATCHES.map((v) => <li key={v} style={{ background: `var(${v})` }} />)}
            </ul>
          </Card>
        </div>
      )}

      <Card className={s.footer} padded={false}>
        <div className={s.footRow}>
          <p className={dirty ? s.dirty : s.clean}><Icon name={dirty ? 'warn' : 'check'} size={16} />{dirty ? 'Unsaved changes' : 'No unsaved changes'}</p>
          <div className={s.footBtns}>
            <button type="button" className={s.textBtn} onClick={discard} disabled={!dirty}>Discard</button>
            <Button variant="primary" loading={busy} onClick={save}>Save settings</Button>
          </div>
        </div>
      </Card>
    </>
  );
}

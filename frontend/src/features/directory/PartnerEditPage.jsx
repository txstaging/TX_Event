'use client';

import { useState } from 'react';
import { useNavigate, useParams } from '@/lib/router';
import { Avatar, Badge, Banner, Button, Card, DataTable, EmptyState, EventStatusBadge, Field, Icon, Input, Select, Skeleton, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { fieldErrors } from '@/lib/formErrors';
import { timeAgo } from '@/lib/tz';
import { directoryApi, PARTNER_KINDS } from './api';
import ContactModal from './components/ContactModal';
import s from './Editor.module.css';

const EMPTY = { id: null, nameEn: '', nameAr: '', type: '', category: '', tier: '', booth: '', website: '', descEn: '', descAr: '', status: 'Draft', contacts: [] };
const FORM_KEYS = ['nameEn', 'nameAr', 'type', 'category', 'tier', 'booth', 'website', 'descEn', 'descAr'];
const pick = (v) => JSON.stringify(FORM_KEYS.map((k) => v[k]));

function validate(v) {
  const e = {};
  if (!v.nameEn.trim()) e.nameEn = 'Company name (English) is required';
  if (!v.type) e.type = 'Choose a partner type';
  if (v.website.trim() && !/^https:\/\/[^\s/]+\.[^\s/]+/i.test(v.website.trim())) e.website = 'Use a direct https:// URL (EV-005)';
  return e;
}

/** EX-02 Partner profile — edit · also /exhibitors/new. */
export default function PartnerEditPage() {
  const { partnerId } = useParams();
  const isNew = !partnerId;
  const { data, loading, error, reload } = useAsync(() => (isNew ? Promise.resolve(null) : directoryApi.partner(partnerId)), [partnerId]);
  if (error?.status === 404) return <EmptyState icon="search" title="Partner not found" text="It may have been deleted." action={<Button to="/exhibitors">Back to partners</Button>} />;
  if (error?.status === 403) return <EmptyState icon="shield" title="No access" text="Your role cannot view partners." />;
  if (error) return <EmptyState tone="error" icon="shield" title="Could not load the partner" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  if (loading) return <div className={s.page}><Skeleton height={34} width={260} /><Skeleton height={320} /></div>;
  return <PartnerForm key={`${partnerId || 'new'}-${data?.version ?? 0}`} initial={data || EMPTY} isNew={isNew} onSaved={reload} />;
}

function PartnerForm({ initial, isNew, onSaved }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [v, setV] = useState(initial);
  const [contacts, setContacts] = useState(initial.contacts);
  const [adding, setAdding] = useState(false);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(null); // 'draft' | 'publish' | 'unpublish'
  const [srv, setSrv] = useState({});
  const [fail, setFail] = useState('');
  const errors = { ...validate(v), ...srv };
  const dirty = pick(v) !== pick(initial);
  const set = (k) => (e) => { setV((x) => ({ ...x, [k]: e.target.value })); setSrv({}); setFail(''); };
  const err = (k) => (show ? errors[k] : undefined);

  const submit = async (publish) => {
    setShow(true);
    if (Object.keys(errors).length) return;
    setBusy(publish ? 'publish' : 'draft'); setFail('');
    try {
      const res = await directoryApi.savePartner(v, { publish });
      if (res.publishError) toast.error(`Saved, but not published: ${res.publishError.message}`);
      else toast.success(publish ? `${v.nameEn} published` : 'Draft saved');
      if (isNew) navigate(`/exhibitors/${res.id}`, { replace: true }); else onSaved();
    } catch (e) {
      const f = fieldErrors(e);
      const mapped = { nameEn: f.name, type: f.kind, website: f.websiteUrl, category: f.category, tier: f.tier, booth: f.boothId, descEn: f.description };
      setSrv(Object.fromEntries(Object.entries(mapped).filter(([, m]) => m)));
      if (!Object.keys(f).length) setFail(e.status === 403 ? 'Your role is not allowed to change or publish partners.' : e.message);
    } finally { setBusy(null); }
  };
  const unpublish = async () => {
    setBusy('unpublish'); setFail('');
    try { await directoryApi.unpublishPartner(v.id); toast.success(`${v.nameEn} unpublished`); onSaved(); } catch (e) { setFail(e.message); } finally { setBusy(null); }
  };
  const removeContact = async (c) => {
    try { await directoryApi.removeContact(v.id, c.id); setContacts((l) => l.filter((x) => x.id !== c.id)); toast.success(`${c.name} removed`); } catch (e) { toast.error(e.message); }
  };

  const contactCols = [
    { key: 'name', header: 'Name', width: 230, primary: true, render: (r) => <span className={s.inlineTitle}><Avatar name={r.name} size={32} />{r.name}</span> },
    { key: 'email', header: 'Email', width: 280 },
    { key: 'access', header: 'Access', render: (r) => <Badge tone={r.accessKey === 'admin' ? 'info' : 'neutral'}>{r.access}</Badge> },
    { key: 'rm', header: '', width: 90, align: 'right', render: (r) => <Button size="sm" aria-label={`Remove ${r.name}`} onClick={() => removeContact(r)}>Remove</Button> },
  ];
  const kind = PARTNER_KINDS.find((k) => k.value === v.type)?.label;
  const sub = isNew ? 'Draft · not visible to attendees until published (EV-006)' : `${kind || 'Partner'}${v.tier ? ` · ${v.tier}` : ''}${v.booth ? ` · Booth ${v.booth}` : ''} · ${v.status} v${v.version}`;
  const errCount = Object.keys(errors).length;

  return (
    <div className={s.page}>
      <PageHeader title={isNew ? 'New partner' : v.nameEn || 'Partner'} subtitle={sub}
        breadcrumb={[{ label: 'Speakers & Exhibitors', to: '/exhibitors' }, { label: isNew ? 'New partner' : v.nameEn }]}
        actions={<div className={s.hdrActions}>
          {!isNew && <EventStatusBadge status={v.status} />}
          <Button variant="primary" loading={busy === 'publish'} disabled={!!busy} onClick={() => submit(true)}>Save & publish</Button>
        </div>} />

      {fail && <Banner tone="error" title="Could not save">{fail}</Banner>}
      {show && errCount > 0 && (
        <Banner tone="error" title={`${errCount} field${errCount > 1 ? 's' : ''} need${errCount > 1 ? '' : 's'} attention`}>{Object.values(errors).join(' · ')}</Banner>
      )}

      <div className={s.layout}>
        <div className={s.col}>
          <Card title="Company profile" subtitle="EV-003 · EV-004">
            <div className={s.formGrid}>
              <Field label="Company name (English)" required error={err('nameEn')}>{(p) => <Input {...p} invalid={!!err('nameEn')} value={v.nameEn} onChange={set('nameEn')} />}</Field>
              <Field label="اسم الشركة (عربي)" className={s.rtl}>{(p) => <Input {...p} dir="auto" value={v.nameAr} onChange={set('nameAr')} />}</Field>
              <Field label="Type" required hint="Sponsor · Exhibitor · Investor partner" error={err('type')}>
                {(p) => <Select {...p} invalid={!!err('type')} value={v.type} onChange={set('type')} placeholder="Select a type" options={PARTNER_KINDS} />}
              </Field>
              <Field label="Category" hint="Optional" error={err('category')}>{(p) => <Input {...p} invalid={!!err('category')} value={v.category} onChange={set('category')} />}</Field>
              <Field label="Tier" hint="Optional, e.g. Gold" error={err('tier')}>{(p) => <Input {...p} invalid={!!err('tier')} value={v.tier} onChange={set('tier')} />}</Field>
              <Field label="Booth" hint="Optional — booth code, created if new" error={err('booth')}>{(p) => <Input {...p} invalid={!!err('booth')} value={v.booth} onChange={set('booth')} />}</Field>
              <Field label="Website" error={err('website')}>{(p) => <Input {...p} invalid={!!err('website')} inputMode="url" value={v.website} onChange={set('website')} />}</Field>
              <span />
              <Field label="Description (English)" hint="Shown on the partner page" error={err('descEn')}>{(p) => <Input {...p} invalid={!!err('descEn')} value={v.descEn} onChange={set('descEn')} />}</Field>
              <Field label="Description (Arabic)" hint="Locale fallback (EV-004)">
                {(p) => <Input {...p} dir="auto" value={v.descAr} onChange={set('descAr')} placeholder="Empty — English shown as fallback" />}
              </Field>
            </div>
          </Card>

          <Card title="Assigned contacts / partner users" subtitle={`EX-002 · access limited to ${v.nameEn || 'this company'} in this event`} padded={false} className={s.tableCard}
            action={<Button icon="plus" disabled={isNew} onClick={() => setAdding(true)} title={isNew ? 'Save the partner first' : undefined}>Add contact / partner user</Button>}>
            <div className={s.tableWrap}>
              <DataTable columns={contactCols} rows={contacts} rowKey="id" empty={<EmptyState icon="users" title="No contacts assigned yet" text={isNew ? 'Save the partner first, then add contacts.' : undefined} />} />
            </div>
          </Card>
        </div>

        <div className={s.col}>
          <Banner tone="info" icon="info" title="Partner users have limited access">They can edit this company profile and view leads for {v.nameEn || 'this company'} only. Publishing stays with your team.</Banner>
          <Card title="Publication" subtitle="EV-006">
            <div className={s.meta}>
              <div className={s.metaRow}><Icon name="clock" size={16} /><span>{isNew ? 'Not created yet' : `Created ${timeAgo(v.createdAt)}`}</span></div>
              <div className={s.metaRow}><Icon name="clock" size={16} /><span>{isNew ? '—' : `Edited ${timeAgo(v.updatedAt)}`}</span></div>
              <div className={s.metaRow}><Icon name="clock" size={16} /><span>{v.status === 'Published' ? `Published ${timeAgo(v.publishedAt)} · v${v.version}` : 'Not published yet'}</span></div>
            </div>
          </Card>
        </div>
      </div>

      <Card padded={false}>
        <div className={s.footer}>
          <span className={`${s.status} ${dirty ? s.dirty : ''}`}><Icon name={dirty ? 'info' : 'check'} size={16} />{dirty ? 'Unsaved changes' : 'No unsaved changes'}</span>
          <div className={s.footerBtns}>
            {!isNew && <Button disabled={v.status !== 'Published' || !!busy} loading={busy === 'unpublish'} onClick={unpublish}>Unpublish</Button>}
            <Button disabled={(!dirty && !isNew) || !!busy} loading={busy === 'draft'} onClick={() => submit(false)}>Save draft</Button>
            <Button variant="primary" disabled={!!busy} loading={busy === 'publish'} onClick={() => submit(true)}>Save & publish</Button>
          </div>
        </div>
      </Card>
      <ContactModal open={adding} partnerId={v.id} partnerName={v.nameEn} onClose={() => setAdding(false)} onAdded={(c) => { setContacts((l) => [...l, c]); setAdding(false); }} />
    </div>
  );
}

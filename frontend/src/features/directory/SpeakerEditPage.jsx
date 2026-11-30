'use client';

import { useEffect, useState } from 'react';
import { useNavigate, useParams } from '@/lib/router';
import { Banner, Button, Card, DataTable, EmptyState, EventStatusBadge, Field, Input, Select, Skeleton, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { fieldErrors } from '@/lib/formErrors';
import { directoryApi, SPEAKER_ROLES } from './api';
import s from './Editor.module.css';

const EMPTY = { id: null, nameEn: '', nameAr: '', role: '', jobTitle: '', titleAr: '', company: '', website: '', bioEn: '', bioAr: '', status: 'Draft', sessions: [] };

/** EV-005: links must be direct https:// URLs (the API enforces it too). */
function validate(v) {
  const e = {};
  if (!v.nameEn.trim()) e.nameEn = 'Full name (English) is required';
  if (!v.role) e.role = 'Choose a role';
  const w = v.website.trim();
  if (w && (!/^https:\/\/[^\s/]+\.[^\s/]+/i.test(w) || /redirect|[?&]u=/i.test(w))) e.website = 'Unsafe or unverified link — use a direct https:// URL (EV-005)';
  return e;
}

/** SP-02 Speaker profile — edit (validation) · also /speakers/new. */
export default function SpeakerEditPage() {
  const { speakerId } = useParams();
  const isNew = !speakerId;
  const { data, loading, error, reload } = useAsync(() => (isNew ? Promise.resolve(null) : directoryApi.speaker(speakerId)), [speakerId]);
  if (error?.status === 404) return <EmptyState icon="search" title="Speaker not found" text="It may have been deleted." action={<Button to="/speakers">Back to speakers</Button>} />;
  if (error?.status === 403) return <EmptyState icon="shield" title="No access" text="Your role cannot view speakers." />;
  if (error) return <EmptyState tone="error" icon="shield" title="Could not load the speaker" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  if (loading) return <div className={s.page}><Skeleton height={34} width={260} /><Skeleton height={320} /></div>;
  return <SpeakerForm key={`${speakerId || 'new'}-${data?.version ?? 0}`} initial={data || EMPTY} isNew={isNew} onSaved={reload} />;
}

function SpeakerForm({ initial, isNew, onSaved }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [v, setV] = useState(initial);
  const [show, setShow] = useState(!isNew); // existing profiles open with their validation state, as drawn
  const [busy, setBusy] = useState(null); // 'draft' | 'publish'
  const [srv, setSrv] = useState({}); // field errors reported by the API
  const [fail, setFail] = useState('');
  const errors = { ...validate(v), ...srv };
  const errList = Object.values(errors);
  const set = (k) => (e) => { setV((x) => ({ ...x, [k]: e.target.value })); setSrv({}); setFail(''); };
  const err = (k) => (show ? errors[k] : undefined);
  useEffect(() => { setShow(!isNew); }, [isNew]);

  const submit = async (publish) => {
    setShow(true);
    if (publish && errList.length) return;
    if (!publish && (errors.nameEn || errors.role || errors.website)) return;
    setBusy(publish ? 'publish' : 'draft'); setFail('');
    try {
      const res = await directoryApi.saveSpeaker(v, { publish });
      if (res.publishError) toast.error(`Saved, but not published: ${res.publishError.message}`);
      else toast.success(publish ? `${v.nameEn} published` : 'Draft saved');
      if (isNew) navigate(`/speakers/${res.id}`, { replace: true }); else onSaved();
    } catch (e) {
      const f = fieldErrors(e);
      const mapped = { nameEn: f.fullName, role: f.role, website: f.websiteUrl, bioEn: f.bio, jobTitle: f.title, company: f.company };
      setSrv(Object.fromEntries(Object.entries(mapped).filter(([, m]) => m)));
      if (!Object.keys(f).length) setFail(e.status === 403 ? 'Your role is not allowed to change or publish speakers.' : e.message);
    } finally { setBusy(null); }
  };

  const sessionCols = [
    { key: 'title', header: 'Session', width: 300, primary: true },
    { key: 'when', header: 'Date · Time', width: 160 },
    { key: 'room', header: 'Role', width: 120 },
    { key: 'status', header: 'Status', render: (r) => <EventStatusBadge status={r.status} /> },
  ];
  const roleLabel = SPEAKER_ROLES.find((r) => r.value === v.role)?.label || v.role;

  return (
    <div className={s.page}>
      <PageHeader
        title={isNew ? 'New speaker' : v.nameEn || 'Speaker'}
        breadcrumb={[{ label: 'Speakers & Exhibitors', to: '/speakers' }, { label: isNew ? 'New speaker' : v.nameEn }]}
        subtitle={isNew ? 'Draft · not visible to attendees until published (EV-006)' : `${roleLabel} · ${v.status} v${v.version} · last edited ${v.lastEdited} (EV-006)`}
        actions={<div className={s.hdrActions}>
          {!isNew && <EventStatusBadge status={v.status} />}
          <Button loading={busy === 'draft'} disabled={!!busy} onClick={() => submit(false)}>Save draft</Button>
          <Button variant="primary" loading={busy === 'publish'} disabled={!!busy} onClick={() => submit(true)}>{isNew ? 'Publish' : v.status === 'Published' ? 'Publish changes' : 'Publish'}</Button>
        </div>} />

      {fail && <Banner tone="error" title="Could not save">{fail}</Banner>}
      {show && errList.length > 0 && (
        <Banner tone="error" title={`${errList.length} field${errList.length > 1 ? 's' : ''} need${errList.length > 1 ? '' : 's'} attention`}>
          {errors.website && !errors.nameEn && !errors.role && errList.length === 1 ? 'The website link failed the safety check. Use a direct https:// link to publish.' : errList.join(' · ')}
        </Banner>
      )}

      <div className={s.layout}>
        <div className={s.col}>
          <Card title="Identity" subtitle="Required fields: Proposed (SRS doesn’t list them)">
            <div className={s.formGrid}>
              <Field label="Full name (English)" required hint="Shown on profile" error={err('nameEn')}>
                {(p) => <Input {...p} invalid={!!err('nameEn')} value={v.nameEn} onChange={set('nameEn')} />}
              </Field>
              <Field label="الاسم الكامل (عربي)" hint="يظهر في الملف" className={s.rtl}>
                {(p) => <Input {...p} dir="auto" value={v.nameAr} onChange={set('nameAr')} />}
              </Field>
              <Field label="Role" required hint="Speaker, mentor, investor, jury or moderator (EV-002)" error={err('role')}>
                {(p) => <Select {...p} invalid={!!err('role')} value={v.role} onChange={set('role')} placeholder="Select a role" options={SPEAKER_ROLES} />}
              </Field>
              <Field label="Job title (English)" hint="Optional" error={err('jobTitle')}>{(p) => <Input {...p} invalid={!!err('jobTitle')} value={v.jobTitle} onChange={set('jobTitle')} />}</Field>
              <Field label="Company" hint="Optional" error={err('company')}>{(p) => <Input {...p} invalid={!!err('company')} value={v.company} onChange={set('company')} />}</Field>
              <Field label="Website / LinkedIn" error={err('website')}>
                {(p) => <Input {...p} invalid={!!err('website')} inputMode="url" value={v.website} onChange={set('website')} />}
              </Field>
              <Field label="Bio (English)" hint="Shown on profile and session pages" error={err('bioEn')}>{(p) => <Input {...p} invalid={!!err('bioEn')} value={v.bioEn} onChange={set('bioEn')} />}</Field>
              <Field label="Bio (Arabic)" hint="Locale fallback (EV-004)">
                {(p) => <Input {...p} dir="auto" value={v.bioAr} onChange={set('bioAr')} placeholder="Empty — English shown as fallback" />}
              </Field>
            </div>
          </Card>

          <Card title="Attached sessions" subtitle="Linked from Agenda (EV-002)" padded={false} className={s.tableCard} action={<Button to="/agenda/sessions">Attach session</Button>}>
            <div className={s.tableWrap}>
              <DataTable columns={sessionCols} rows={v.sessions} rowKey="id" empty={<EmptyState icon="cal" title="No sessions attached yet" />} />
            </div>
          </Card>
        </div>

        <div className={s.col}>
          <Card title="Publication" subtitle="EV-006">
            <dl className={s.meta}>
              <div><dt>Status</dt><dd><EventStatusBadge status={v.status} /></dd></div>
              <div><dt>Created</dt><dd>{isNew ? 'Now' : v.authoredBy}</dd></div>
              <div><dt>Last edited</dt><dd>{isNew ? '—' : v.lastEdited}</dd></div>
              <div><dt>Before that</dt><dd>{isNew ? '—' : v.before}</dd></div>
            </dl>
          </Card>
          <Card title="Photo" subtitle="Photo link">
            <dl className={s.meta}><div><dt>Link</dt><dd>{v.photo || 'No photo yet'}</dd></div></dl>
          </Card>
          <Banner tone="info" icon="info" title="Speaker profiles are edited by your team">Speakers can’t edit their own profile yet.</Banner>
        </div>
      </div>
    </div>
  );
}

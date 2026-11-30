'use client';

import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from '@/lib/router';
import { Badge, Banner, Button, Card, ConfirmDialog, EmptyState, Field, Icon, Input, Modal, Select, Skeleton, Textarea, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync, useDisclosure } from '@/lib/hooks';
import { feedForType, feedLabel, newsApi } from './api';
import { NEWS_STATUS_TONE } from './mock';
import { errorText, fieldErrors, isForbidden } from './errors';
import AiAssistCard from './components/AiAssistCard';
import Checklist from './components/Checklist';
import s from './NewsEditPage.module.css';

const NEEDS_LINK_FEED = 'event_news';
const NO_LINK_TYPES = ['Announcement', 'Event alert'];
const LINK_ERROR = 'Choose the session, speaker or exhibitor this item is about';

/** NH-02 Edit item (+ /news/new) with AI draft assist, validation and the publish dialog (NH-02a). */
export default function NewsEditPage() {
  const { newsId = 'new' } = useParams();
  const { data, loading, error, reload } = useAsync(() => newsApi.getDraft(newsId), [newsId]);
  if (isForbidden(error)) return <EmptyState icon="shield" title="No access to News & Editorial" text="Your role can’t edit news items." action={<Button to="/news">Back to the queue</Button>} />;
  if (error) return <EmptyState tone="error" icon="x-circle" title="Could not load this item" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  if (loading || !data) return <><PageHeader title="Edit item" /><Skeleton height={320} /></>;
  if (data.statusKey === 'retracted') return <EmptyState icon="x-circle" title="This item was retracted" text="Retracted items can’t be edited. Their history stays available." action={<Button to={`/news/${newsId}/versions`}>View history</Button>} />;
  return <Editor key={newsId} item={data} isNew={newsId === 'new'} />;
}

function Editor({ item, isNew }) {
  const navigate = useNavigate();
  const toast = useToast();
  const meta = newsApi.meta;
  const live = item.statusKey === 'published' || item.statusKey === 'corrected';
  const [f, setF] = useState(item);
  const [apiErr, setApiErr] = useState('');
  const [fieldErrs, setFieldErrs] = useState({});
  const [note, setNote] = useState('');
  const [noteErr, setNoteErr] = useState();
  const [aiBusy, setAiBusy] = useState('');
  const [showErrors, setShowErrors] = useState(!isNew);
  const [bannerOpen, setBannerOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const publish = useDisclosure();
  const preview = useDisclosure();
  const del = useDisclosure();
  const linkOpts = useMemo(() => {
    const o = item.linkedOptions || meta.linkedRecords;
    return f.linked && !o.some((x) => (x.value ?? x) === f.linked) ? [...o, { value: f.linked, label: `${f.linked.split(':')[0]} · linked record` }] : o;
  }, [item.linkedOptions, f.linked, meta.linkedRecords]);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const setType = (e) => setF((p) => ({ ...p, type: e.target.value, feed: feedForType(e.target.value) }));
  const needsLink = f.feed === NEEDS_LINK_FEED && !NO_LINK_TYPES.includes(f.type);

  const checks = [
    { label: 'Headline EN / AR present', ok: !!(f.headlineEn.trim() && f.headlineAr.trim()) },
    { label: 'Excerpt within limit', ok: f.excerptEn.length <= 280 && f.excerptAr.length <= 280 && !!(f.excerptEn || f.excerptAr) },
    { label: f.linked || !needsLink ? 'Linked record chosen' : 'Linked record missing', ok: !!f.linked || !needsLink },
    { label: 'AI use disclosed', ok: true },
  ];
  const errors = checks.filter((c) => !c.ok).length;
  const linkError = showErrors && needsLink && !f.linked ? LINK_ERROR : fieldErrs.linkedRecordId || fieldErrs.linkedRecordType;
  useEffect(() => { if (f.linked) setBannerOpen(true); }, [f.linked]);

  const fail = (e) => {
    setFieldErrs(fieldErrors(e));
    if (isForbidden(e)) toast.error?.('You don’t have permission to do that');
    setApiErr(errorText(e));
  };
  const insert = async (key) => {
    if (isNew) { toast.error?.('Save the draft first — AI suggestions work on a saved item'); return; }
    setAiBusy(key); setApiErr('');
    try {
      await newsApi.save(item.id, f);
      const r = await newsApi.assist(item.id, key);
      setF((p) => ({ ...p, ...r }));
      toast.success?.('Suggestion inserted — review it before publishing');
    } catch (e) { fail(e); } finally { setAiBusy(''); }
  };
  const trySave = async () => {
    setBusy(true); setApiErr(''); setFieldErrs({});
    try {
      const r = await newsApi.save(item.id, f);
      toast.success?.('Draft saved');
      if (isNew) navigate(`/news/${r.id}`);
    } catch (e) { fail(e); setShowErrors(true); } finally { setBusy(false); }
  };
  const tryPublish = () => { setShowErrors(true); setApiErr(''); if (errors === 0) publish.onOpen(); };
  const doPublish = async () => {
    if (live && note.trim().length < 3) { setNoteErr('Describe what changed (at least 3 characters)'); return; }
    setBusy(true); setApiErr('');
    try {
      if (live) await newsApi.correct(item.id, f, note.trim()); else await newsApi.publish(item.id, f);
      publish.onClose();
      toast.success?.(live ? 'Correction published' : 'Item published');
      navigate(live ? `/news/${item.id}/versions` : '/news');
    } catch (e) { publish.onClose(); fail(e); setShowErrors(true); } finally { setBusy(false); }
  };
  const doDelete = async () => { await newsApi.remove(item.id); del.onClose(); toast.success?.('Draft discarded'); navigate('/news'); };

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'News & Editorial', to: '/news' }, { label: isNew ? 'New item' : (f.headlineEn || 'Edit item') }]}
        title={isNew ? 'New item' : live ? 'Correct item' : 'Edit item'}
        subtitle={isNew ? 'Draft v1 · you are the author · AI suggestions are not part of the item until you insert them (NH-008)' : `Draft v${item.version} · authored by ${item.author} ${item.age} · AI suggestions are not part of the item until you insert them (NH-008)`}
        actions={<><Badge tone={NEWS_STATUS_TONE[item.status] || 'warning'} dot>{item.status}</Badge><Button onClick={preview.onOpen}>Preview</Button></>} />

      {apiErr && <Banner tone="error" icon="x-circle" title="Couldn’t complete that"><span>{apiErr}</span></Banner>}
      {showErrors && errors > 0 && bannerOpen && (
        <Banner tone="error" icon="x-circle" title="Can’t publish yet"
          action={<button type="button" className={s.dismiss} aria-label="Dismiss" onClick={() => setBannerOpen(false)}><Icon name="x" size={16} /></button>}>
          {needsLink && !f.linked ? 'Link the speaker, session or exhibitor this item is about. News must be about events on this platform.' : 'Fix the items in the checklist, then publish.'}
        </Banner>
      )}

      <div className={s.layout}>
        <div className={s.col}>
          <Card title="Item type & feed" subtitle="NH-002 · NH-015">
            <div className={s.grid}>
              <Field label="Type" required hint="Operational types go to Operational updates">
                {(p) => <Select {...p} value={f.type} onChange={setType} options={meta.types} />}
              </Field>
              <Field label="Feed" hint="Set by type">{(p) => <Input {...p} value={feedLabel(f.feed)} disabled readOnly />}</Field>
              <Field label="Category" hint="Used for filters" className={s.full}>
                {(p) => <Select {...p} value={f.category} onChange={set('category')} placeholder="Choose a category" options={meta.categories} />}
              </Field>
            </div>
          </Card>

          <Card title="Content" subtitle="Arabic and English · fallback per event setting (EV-004)">
            <div className={s.grid}>
              <Field label="Headline (English)" required hint="Max 90 characters" error={fieldErrs.title}>{(p) => <Input {...p} maxLength={90} value={f.headlineEn} onChange={set('headlineEn')} />}</Field>
              <Field label="العنوان (عربي)" required hint="بحد أقصى ٩٠ حرفًا" className={s.rtl}>{(p) => <Input {...p} dir="rtl" maxLength={90} value={f.headlineAr} onChange={set('headlineAr')} />}</Field>
              <Field label="Excerpt (English)" required hint="Max 280 characters">{(p) => <Textarea {...p} rows={2} maxLength={280} value={f.excerptEn} onChange={set('excerptEn')} />}</Field>
              <Field label="المقتطف (عربي)" required hint="بحد أقصى ٢٨٠ حرفًا" className={s.rtl}>{(p) => <Textarea {...p} dir="rtl" rows={2} maxLength={280} value={f.excerptAr} onChange={set('excerptAr')} />}</Field>
            </div>
          </Card>

          <Card title="Linked event record" subtitle="Every item links to a record on this platform (DEC-NH-01)">
            <div className={s.grid}>
              <Field label="Event" required hint="Current event">{(p) => <Select {...p} value={f.event} disabled options={[f.event]} />}</Field>
              <Field label="Linked record" required={needsLink} error={linkError}>
                {(p) => <Select {...p} invalid={!!linkError} value={f.linked} onChange={set('linked')} placeholder="—" options={linkOpts} />}
              </Field>
            </div>
          </Card>
        </div>

        <div className={s.col}>
          {!live && <AiAssistCard onInsert={insert} busy={aiBusy} />}
          <Checklist items={checks} />
        </div>
      </div>

      <Card className={s.footer} padded={false}>
        <div className={s.footRow}>
          <p className={errors ? s.footErr : s.footOk}><Icon name={errors ? 'warn' : 'check'} size={16} />{errors ? `${errors} error${errors > 1 ? 's' : ''} · Publish is disabled` : 'Ready to publish'}</p>
          <div className={s.footBtns}>
            {isNew && <button type="button" className={s.textBtn} onClick={del.onOpen}>Discard draft</button>}
            {!live && <Button loading={busy} onClick={trySave}>Save draft</Button>}
            <Button variant="primary" disabled={errors > 0 || busy} onClick={tryPublish}>{live ? 'Publish correction' : 'Publish'}</Button>
          </div>
        </div>
      </Card>

      <ConfirmDialog open={publish.open} onClose={publish.onClose} onConfirm={doPublish} loading={busy} title={`Publish “${f.headlineEn.split(':')[0] || 'this item'}”?`} confirmLabel={live ? 'Publish correction' : 'Publish now'}>
        {live ? 'The item stays live with a “corrected” label and a new version.' : 'It appears in the app right away. You can correct or retract it later.'}
        {live && <div style={{ marginTop: 12 }}><Field label="What changed?" required error={noteErr}>{(p) => <Input {...p} value={note} invalid={!!noteErr} onChange={(e) => { setNote(e.target.value); setNoteErr(undefined); }} />}</Field></div>}
      </ConfirmDialog>
      <ConfirmDialog open={del.open} onClose={del.onClose} onConfirm={doDelete} tone="danger" title="Discard this draft?" confirmLabel="Discard draft">
        Nothing has been saved yet, so the text you typed is lost.
      </ConfirmDialog>
      <Modal open={preview.open} onClose={preview.onClose} title="Preview" subtitle="How the item appears in the attendee app" footer={<Button onClick={preview.onClose}>Close</Button>}>
        <h3 className={s.pvTitle}>{f.headlineEn || 'Untitled'}</h3>
        <p>{f.excerptEn}</p>
        <p dir="rtl" className={s.pvAr}><b>{f.headlineAr}</b><br />{f.excerptAr}</p>
      </Modal>
    </>
  );
}

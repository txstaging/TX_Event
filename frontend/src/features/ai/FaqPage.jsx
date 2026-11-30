'use client';

import { useEffect, useState } from 'react';
import { Badge, Banner, Button, Card, DataTable, EmptyState, Field, Input, Select, SearchInput, Skeleton, Textarea, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { useAsync } from '@/lib/hooks';
import SubNav, { COPILOT_TABS } from './components/SubNav';
import { aiApi } from './api';
import { errorText, fieldErrors, isForbidden } from './errors';
import s from './ai.module.css';
import f from './FaqPage.module.css';

const BLANK = { id: 'new', qEn: '', qAr: '', aEn: '', aAr: '', status: 'Draft', q: 'New question' };

/** AIC-03 FAQ management — list + edit item (validation). Items live in the backend `directory` module. */
export default function FaqPage() {
  const { event } = useSession();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [lang, setLang] = useState('Any');
  const [status, setStatus] = useState('All');
  const [sel, setSel] = useState(null);
  const [form, setForm] = useState(BLANK);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [apiErr, setApiErr] = useState('');
  const [srvErrs, setSrvErrs] = useState({});
  const { data: rows, loading, error, reload } = useAsync(
    () => aiApi.faqList(event.id, { q: q.trim() || undefined, language: lang === 'Any' ? undefined : lang, status: status === 'All' ? undefined : status.toLowerCase() }),
    [event.id, q, lang, status],
  );

  const pick = (r) => { setSel(r.id); setForm(r); setTried(false); setApiErr(''); setSrvErrs({}); };
  const add = () => { setSel('new'); setForm(BLANK); setTried(false); setApiErr(''); setSrvErrs({}); };
  // Select the first item once the list arrives.
  useEffect(() => { if (rows && sel === null) { if (rows[0]) pick(rows[0]); else add(); } }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (e) => setForm((v) => ({ ...v, [k]: e.target.value }));

  const errors = {};
  if (!form.qEn.trim()) errors.qEn = 'Enter the question.';
  if (!form.aEn.trim()) errors.aEn = 'Enter the English answer.';
  if (!form.aAr.trim()) errors.aAr = 'An Arabic answer is required before this item can be published.';
  const count = Object.keys(errors).length;
  const show = (k) => (tried ? errors[k] : undefined) || srvErrs[k];

  const save = async (publish) => {
    setTried(true); setApiErr(''); setSrvErrs({});
    if (!form.qEn.trim() || !form.aEn.trim() || (publish && !form.aAr.trim())) return;
    setBusy(true);
    try {
      const saved = await aiApi.faqSave(event.id, form, publish);
      toast.success(publish ? 'FAQ published' : form.status === 'Published' ? 'Changes saved' : 'Draft saved');
      setSel(saved.id); setForm(saved); setTried(false);
      reload();
    } catch (e) {
      const fe = fieldErrors(e);
      setSrvErrs({ qEn: fe.question, aEn: fe.answer });
      setApiErr(isForbidden(e) ? 'You don’t have permission to edit the FAQ.' : errorText(e));
    } finally { setBusy(false); }
  };

  const isNew = sel === 'new';
  const filtered = q || lang !== 'Any' || status !== 'All';
  return (
    <div className={s.page}>
      <PageHeader title="FAQ" breadcrumb={[{ label: 'AI Copilot', to: '/ai/copilot' }, { label: 'FAQ' }]}
        subtitle="Bilingual answers the Copilot can cite. Saved changes are versioned with editor and time (EV-006)."
        actions={<Button variant="primary" icon="plus" onClick={add}>Add question</Button>} />
      <SubNav items={COPILOT_TABS} label="AI Copilot sections" />
      <div className={s.toolbar}>
        <SearchInput value={q} onChange={setQ} placeholder="Search questions…" />
        <Select aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value)} options={[{ value: 'Any', label: 'Language: Any' }, { value: 'EN', label: 'Language: EN' }, { value: 'AR', label: 'Language: AR' }]} />
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: 'All', label: 'Status: All' }, { value: 'Published', label: 'Status: Published' }, { value: 'Draft', label: 'Status: Draft' }]} />
      </div>
      {isForbidden(error) ? <EmptyState icon="shield" title="No access" text="Your role can’t view the FAQ." />
        : error ? <EmptyState tone="error" icon="shield" title="Could not load the FAQ" text={error.message} action={<Button onClick={reload}>Try again</Button>} />
          : (
            <div className={f.layout}>
              <Card padded={false}>
                {loading && !rows ? <div style={{ padding: 16 }}><Skeleton height={14} width="80%" /></div> : (
                  <DataTable className={s.flat} rowKey="id" caption="FAQ items" rows={rows || []} selectedKey={sel} onRowClick={pick}
                    empty={<EmptyState icon="help" title={filtered ? 'No questions match' : 'No FAQ items yet'} text={filtered ? 'Clear the search or filters.' : 'Add the first question the Copilot can cite.'} />}
                    columns={[
                      { key: 'q', header: 'Question', primary: true },
                      { key: 'lang', header: 'Lang.', hideBelow: 'sm' },
                      { key: 'status', header: 'Status', render: (r) => <Badge tone={r.status === 'Draft' ? 'warning' : 'success'} dot>{r.status}</Badge> },
                      { key: 'verified', header: 'Verified', hideBelow: 'sm' },
                    ]} />
                )}
              </Card>
              <Card title={isNew ? 'New FAQ' : 'Edit FAQ'} subtitle={`${isNew ? 'Not saved yet' : form.q} · ${form.status}`} action={tried && count > 0 ? <Badge tone="error">{count} error{count > 1 ? 's' : ''}</Badge> : null}>
                <div className="stack">
                  {apiErr && <Banner tone="error" icon="x-circle" title="Couldn’t save">{apiErr}</Banner>}
                  {tried && count > 0 && <Banner tone="error" title={`Fix ${count} error${count > 1 ? 's' : ''} before publishing`}>{Object.values(errors)[0]}</Banner>}
                  <Field label="Question (EN)" required error={show('qEn')}>{(p) => <Input {...p} value={form.qEn} invalid={!!show('qEn')} onChange={set('qEn')} />}</Field>
                  <Field label="Question (AR)">{(p) => <Input {...p} dir="rtl" value={form.qAr} onChange={set('qAr')} />}</Field>
                  <Field label="Answer (EN)" required error={show('aEn')}>{(p) => <Textarea {...p} rows={3} value={form.aEn} invalid={!!show('aEn')} onChange={set('aEn')} />}</Field>
                  <Field label="Answer (AR)" required error={show('aAr')} hint="Answers follow the attendee’s app language (AIC-001).">{(p) => <Textarea {...p} dir="rtl" rows={3} value={form.aAr} invalid={!!show('aAr')} onChange={set('aAr')} />}</Field>
                  <div className={s.actionsRow}>
                    <Button loading={busy} onClick={() => save(false)}>{form.status === 'Published' ? 'Save changes' : 'Save draft'}</Button>
                    {form.status !== 'Published' && <Button variant="primary" loading={busy} onClick={() => save(true)}>Publish</Button>}
                  </div>
                </div>
              </Card>
            </div>
          )}
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { useNavigate, useParams } from '@/lib/router';
import { Banner, Button, Card, ConfirmDialog, DataTable, EmptyState, Field, Icon, Input, Modal, Select, Skeleton, Textarea, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { cn } from '@/lib/cn';
import { fieldErrors, isForbidden } from '@/lib/txAdapt';
import { FIELD_TYPES, formsApi } from './api';
import { StatusBadge } from './components/parts';
import FieldSettings from './components/FieldSettings';
import s from './FormBuilderPage.module.css';

const TYPES = Object.keys(FIELD_TYPES);
const rulesText = (f) => (f.required ? ['Required', f.rule].filter(Boolean).join(' · ') : f.rule || 'Optional');

/** RG-02 Form builder — field list editor (add / reorder / remove / required), consents, preview and publish. */
export default function FormBuilderPage() {
  const { formId } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => formsApi.get(formId), [formId]);
  const [form, setForm] = useState(null);
  const [selId, setSelId] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [newField, setNewField] = useState({ label: '', type: TYPES[0] });
  const [preview, setPreview] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [alertOpen, setAlertOpen] = useState(true);
  const [purposeFor, setPurposeFor] = useState(null);
  const [purposeText, setPurposeText] = useState('');
  const [busy, setBusy] = useState('');
  const [banner, setBanner] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');

  useEffect(() => {
    if (!data) return;
    setForm(data);
    setSelId((data.fields.find((f) => f.label === 'Role / job title') || data.fields[0])?.id ?? null);
  }, [data]);

  if (error && isForbidden(error)) return <EmptyState icon="shield" title="No access to this form" text="Your role does not include registration forms." action={<Button to="/registration/forms">Back to forms</Button>} />;
  if (error && error.status === 404) return <EmptyState icon="file" title="Form not found" text="It may have been deleted." action={<Button to="/registration/forms">Back to forms</Button>} />;
  if (error) return <EmptyState tone="error" icon="shield" title="Could not load this form" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  if (loading || !form) return <div className={s.page}><PageHeader title="Form builder" subtitle="Loading…" /><Skeleton height={360} radius={16} /></div>;

  const fields = form.fields;
  const sel = fields.find((f) => f.id === selId);
  const missing = form.consents.filter((c) => !c.purpose.trim());
  const patchField = (id, patch) => setForm((f) => ({ ...f, fields: f.fields.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  const move = (from, to) => setForm((f) => {
    if (to < 0 || to >= f.fields.length || from === to) return f;
    const next = [...f.fields]; next.splice(to, 0, next.splice(from, 1)[0]);
    return { ...f, fields: next };
  });
  const remove = (id) => { setForm((f) => ({ ...f, fields: f.fields.filter((x) => x.id !== id) })); if (selId === id) setSelId(null); };
  const add = (e) => {
    e.preventDefault();
    if (!newField.label.trim()) return;
    const id = `f${Date.now()}`;
    setForm((f) => ({ ...f, fields: [...f.fields, { id, label: newField.label.trim(), type: newField.type, required: false, labelAr: '', rule: '', options: '' }] }));
    setSelId(id); setAdding(false); setNewField({ label: '', type: TYPES[0] });
  };
  const savePurpose = (e) => {
    e.preventDefault();
    if (!purposeText.trim()) return;
    setForm((f) => ({ ...f, consents: f.consents.map((c) => (c.id === purposeFor.id ? { ...c, purpose: purposeText.trim(), note: purposeText.trim() } : c)) }));
    setPurposeFor(null);
  };
  const failed = (ex, what) => {
    setPublishing(false);
    if (isForbidden(ex)) { setBanner('You do not have permission to edit registration forms.'); toast.error('No permission to edit forms'); return; }
    const fe = fieldErrors(ex);
    const first = Object.entries(fe)[0];
    setBanner(first ? `${first[1]} (${first[0]})` : ex.message || `Could not ${what}`);
    toast.error(`Could not ${what}`);
  };
  const afterSave = (saved) => {
    setForm(saved);
    if (formId === 'form-new' && saved.id !== 'form-new') nav(`/registration/forms/${saved.id}`);
  };
  const saveDraft = async () => {
    setBusy('save'); setBanner('');
    try { afterSave(await formsApi.save(formId, form)); toast.success('Draft saved · attendees keep seeing the published version'); }
    catch (ex) { failed(ex, 'save the form'); } finally { setBusy(''); }
  };
  const publish = async () => {
    setBusy('publish'); setBanner('');
    try {
      const res = await formsApi.publish(formId, form);
      afterSave(res); setPublishing(false);
      toast.success(`Published as v${res.version}`);
    } catch (ex) { failed(ex, 'publish the form'); } finally { setBusy(''); }
  };
  const saveName = (e) => {
    e.preventDefault();
    if (!nameDraft.trim()) return;
    setForm((f) => ({ ...f, name: nameDraft.trim() })); setRenaming(false);
  };

  const fieldCols = [
    { key: 'label', header: 'Field', width: 240, render: (f) => (
      <span className={cn(s.fieldCell, dragId === f.id && s.dragging)} draggable
        onDragStart={() => setDragId(f.id)} onDragEnd={() => setDragId(null)} onDragOver={(e) => e.preventDefault()}
        onDrop={() => { move(fields.findIndex((x) => x.id === dragId), fields.findIndex((x) => x.id === f.id)); setDragId(null); }}>
        <Icon name="grip" size={16} className={s.grip} />
        <span className={s.name}>{f.label}{f.required ? ' *' : ''}</span>
      </span>) },
    { key: 'type', header: 'Type', width: 200, hideBelow: 'sm' },
    { key: 'rules', header: 'Rules', render: (f) => <span className={s.rules}>{rulesText(f)}</span> },
    { key: 'ops', header: '', align: 'right', width: 112, render: (f) => {
      const i = fields.findIndex((x) => x.id === f.id);
      return (
        <span className={s.ops} onClick={(e) => e.stopPropagation()}>
          <button className={s.icoBtn} aria-label={`Move ${f.label} up`} disabled={i === 0} onClick={() => move(i, i - 1)}><Icon name="chevron-up" size={16} /></button>
          <button className={cn(s.icoBtn, s.flip)} aria-label={`Move ${f.label} down`} disabled={i === fields.length - 1} onClick={() => move(i, i + 1)}><Icon name="chevron-up" size={16} /></button>
          <button className={s.icoBtn} aria-label={`Remove ${f.label}`} onClick={() => remove(f.id)}><Icon name="x" size={16} /></button>
        </span>
      );
    } },
  ];
  const consentCols = [
    { key: 'name', header: 'Consent', width: 260, render: (c) => <span className={s.fieldCell}><Icon name="grip" size={16} className={s.grip} /><span className={s.name}>{c.name}</span></span> },
    { key: 'purpose', header: 'Purpose', width: 230, render: (c) => <StatusBadge status={c.purpose.trim() ? 'Purpose set' : 'Purpose missing'} /> },
    { key: 'note', header: '', render: (c) => (c.purpose.trim() ? <span className={s.rules}>{c.note}</span>
      : <button className={s.linkBtn} onClick={(e) => { e.stopPropagation(); setPurposeFor(c); setPurposeText(''); }}>{c.note}</button>) },
  ];

  return (
    <div className={s.page}>
      <PageHeader title={form.name} subtitle={`${form.status} v${form.version}${form.unpublished ? ' · unpublished changes' : ''} · edits create a new version · AR / EN labels per field (EV-004)`}
        breadcrumb={[{ label: 'Registration forms', to: '/registration/forms' }, { label: form.name }]}
        actions={<><StatusBadge status={form.status} /><Button onClick={() => { setNameDraft(form.name); setRenaming(true); }}>Rename</Button><Button onClick={() => setPreview(true)}>Preview</Button><Button loading={busy === 'save'} onClick={saveDraft}>Save draft</Button><Button variant="primary" onClick={() => (missing.length ? (setAlertOpen(true), toast.error(`Add a data purpose to “${missing[0].name}” before publishing`)) : setPublishing(true))}>Publish changes</Button></>} />

      {banner && <Banner tone="error" title="Could not save">{banner}</Banner>}
      {alertOpen && missing.length > 0 && (
        <Banner tone="error" icon="x-circle" title={`${missing.length} consent${missing.length > 1 ? 's need' : ' needs'} a data purpose`}
          action={<button className={s.close} aria-label="Dismiss" onClick={() => setAlertOpen(false)}><Icon name="x" size={16} /></button>}>
          {`“${missing[0].name}” has no purpose text. Each consent must say why the data is used.`}
        </Banner>
      )}

      <div className={s.layout}>
        <div className={s.main}>
          <Card padded={false} title="Section · About you" subtitle="Drag to reorder" action={<Button icon="plus" onClick={() => setAdding(true)}>Add field</Button>} className={s.sec}>
            <DataTable className={s.flat} columns={fieldCols} rows={fields} selectedKey={selId} onRowClick={(f) => setSelId(f.id)} caption="Form fields"
              empty={<EmptyState icon="file" title="No fields yet" text="Add the first field to this section." action={<Button onClick={() => setAdding(true)}>Add field</Button>} />} />
          </Card>
          <Card padded={false} title="Section · Consents" subtitle="RG-006 · separate, unticked by default — Proposed" className={s.sec}>
            <DataTable className={s.flat} columns={consentCols} rows={form.consents} caption="Consents"
              empty={<EmptyState icon="shield" title="No consents" text="Consents are separate and unticked by default." />} />
          </Card>
        </div>
        <FieldSettings field={sel} onChange={(patch) => patchField(sel.id, patch)} />
      </div>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add field" subtitle="Appended to Section · About you"
        footer={<><Button onClick={() => setAdding(false)}>Cancel</Button><Button variant="primary" type="submit" form="add-field">Add field</Button></>}>
        <form id="add-field" onSubmit={add} className={s.form}>
          <Field label="Label (English)" required>{(p) => <Input {...p} autoFocus value={newField.label} onChange={(e) => setNewField({ ...newField, label: e.target.value })} />}</Field>
          <Field label="Type">{(p) => <Select {...p} options={TYPES} value={newField.type} onChange={(e) => setNewField({ ...newField, type: e.target.value })} />}</Field>
        </form>
      </Modal>

      <Modal open={!!purposeFor} onClose={() => setPurposeFor(null)} title="Data purpose" subtitle={purposeFor?.name}
        footer={<><Button onClick={() => setPurposeFor(null)}>Cancel</Button><Button variant="primary" type="submit" form="purpose-form">Save purpose</Button></>}>
        <form id="purpose-form" onSubmit={savePurpose}>
          <Field label="Why is this data used?" required>{(p) => <Textarea {...p} rows={3} value={purposeText} onChange={(e) => setPurposeText(e.target.value)} />}</Field>
        </form>
      </Modal>

      <Modal open={preview} onClose={() => setPreview(false)} title={`Preview · ${form.name}`} subtitle="How attendees see this form (English)"
        footer={<Button onClick={() => setPreview(false)}>Close</Button>}>
        <div className={s.form}>
          {fields.map((f) => (
            <Field key={f.id} label={f.label} required={f.required}>
              {(p) => (f.type.includes('choice') || f.type.includes('tags')
                ? <Select {...p} disabled placeholder="Select…" options={f.options ? f.options.split(',').map((o) => o.trim()) : []} />
                : <Input {...p} disabled placeholder={f.type} />)}
            </Field>
          ))}
          {form.consents.map((c) => <label key={c.id} className={s.consent}><input type="checkbox" disabled /> <span><b>{c.name}</b>{c.purpose && <small>{c.purpose}</small>}</span></label>)}
        </div>
      </Modal>

      <Modal open={renaming} onClose={() => setRenaming(false)} title="Rename form"
        footer={<><Button onClick={() => setRenaming(false)}>Cancel</Button><Button variant="primary" type="submit" form="rename-form">Rename</Button></>}>
        <form id="rename-form" onSubmit={saveName}>
          <Field label="Form name" required>{(p) => <Input {...p} autoFocus value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} />}</Field>
        </form>
      </Modal>

      <ConfirmDialog open={publishing} onClose={() => setPublishing(false)} onConfirm={publish} loading={busy === 'publish'} title="Publish changes?" confirmLabel="Publish">
        This publishes <b>v{form.version + 1}</b> of {form.name}. Existing submissions keep the version they used.
      </ConfirmDialog>
    </div>
  );
}

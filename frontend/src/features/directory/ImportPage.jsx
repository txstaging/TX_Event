'use client';

import { useRef, useState } from 'react';
import { useNavigate } from '@/lib/router';
import { Badge, Banner, Button, Card, DataTable, EmptyState, Icon, Segmented, Skeleton, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { directoryApi } from './api';
import s from './Import.module.css';

const MAX_BYTES = 5_000_000;
const TEMPLATES = {
  speakers: 'full_name_en,full_name_ar,role,job_title,company,website,email\nJane Doe,جين دو,speaker,CEO,Acme,https://acme.example,jane@acme.example\n',
  partners: 'name_en,name_ar,type,category,tier,website,description_en,description_ar\nAcme Pay,أكمي باي,sponsor,Fintech,Gold,https://acme.example,Payments for teams,مدفوعات للفرق\n',
};
const KINDS = [{ value: 'speakers', label: 'Speakers & mentors' }, { value: 'partners', label: 'Exhibitors & sponsors' }];
const fmtSize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** IM-01 Content import — validation results (CSV is validated by the API; nothing is saved until you import). */
export default function ImportPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const input = useRef(null);
  const [kind, setKind] = useState('speakers');
  const [file, setFile] = useState(null); // { name, size, csv }
  const [result, setResult] = useState(null);
  const [checking, setChecking] = useState(false);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState('');

  const validate = async (f, k) => {
    setChecking(true); setFail(''); setResult(null);
    try {
      setResult(await directoryApi.validateImport(k, f.csv));
    } catch (err) {
      setFail(err.status === 403 ? 'Your role is not allowed to import content.' : err.message);
    } finally { setChecking(false); }
  };
  const pick = async (f) => {
    if (!f) return;
    if (!/\.csv$/i.test(f.name)) { toast.error('Please choose a .csv file'); return; }
    if (f.size > MAX_BYTES) { toast.error('That file is larger than 5 MB'); return; }
    const next = { name: f.name, size: fmtSize(f.size), csv: await f.text() };
    setFile(next);
    validate(next, kind);
  };
  const changeKind = (k) => { setKind(k); if (file) validate(file, k); else setResult(null); };
  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([TEMPLATES[kind]], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = `${kind}-template.csv`; a.click();
    URL.revokeObjectURL(url);
  };
  const doImport = async () => {
    setBusy(true); setFail('');
    try {
      const r = await directoryApi.commitImport(kind, file.csv);
      toast.success(`${r.inserted} row${r.inserted === 1 ? '' : 's'} imported as Draft`);
      navigate(kind === 'speakers' ? '/speakers' : '/exhibitors');
    } catch (err) { setFail(err.status === 403 ? 'Your role is not allowed to import content.' : err.message); } finally { setBusy(false); }
  };

  const columns = [
    { key: 'row', header: 'Row', width: 80 },
    { key: 'name', header: 'Name', width: 230, primary: true },
    { key: 'problem', header: 'Problem', width: 240, render: (r) => <Badge tone={r.tone}>{r.problem}</Badge> },
    { key: 'detail', header: 'Detail' },
  ];
  const sm = result?.summary;

  return (
    <div className={s.page}>
      <PageHeader title="Import speakers & partners" breadcrumb={[{ label: 'Speakers & Exhibitors', to: '/speakers' }, { label: 'Import' }]}
        subtitle="Upload a CSV. Rows are checked for duplicates, missing mandatory fields and unsafe links before anything is saved (EV-005)."
        actions={<Button icon="dl" onClick={downloadTemplate}>Download template</Button>} />
      <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => { pick(e.target.files[0]); e.target.value = ''; }} />

      <Segmented items={KINDS} value={kind} onChange={changeKind} />
      {fail && <Banner tone="error" title="Could not complete">{fail}</Banner>}

      <div className={`${s.drop} ${drag ? s.dragOn : ''}`} role="button" tabIndex={0}
        onClick={() => input.current?.click()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]); }}>
        <Icon name="upload" size={20} />
        <span><b>Drop a CSV here</b> or choose a file to {file ? 'validate it again' : 'validate it'}</span>
      </div>

      {checking && <Skeleton height={148} />}
      {!checking && !result && !fail && <EmptyState icon="upload" title="No file yet" text="Choose a CSV to see which rows are valid. Use “Download template” for the expected columns." />}

      {result && file && (
        <>
          <Card title={file.name} subtitle={`${file.size} · ${result.total} row${result.total === 1 ? '' : 's'} checked just now`} action={<Button onClick={() => input.current?.click()}>Replace file</Button>}>
            <div className={s.summary}>
              <div><span>Valid rows</span><Badge tone="success" dot>{sm.valid}</Badge></div>
              <div><span>Duplicates</span><Badge tone="warning">{sm.duplicates}</Badge></div>
              <div><span>Missing mandatory fields</span><Badge tone="error">{sm.missing}</Badge></div>
              <div><span>Unsafe links</span><Badge tone="error">{sm.unsafe}</Badge></div>
            </div>
          </Card>
          <Card title="Rows that will be skipped" subtitle="Fix in the file and re-upload, or import valid rows only" padded={false} className={s.tableCard}>
            <div className={s.tableWrap}>
              <DataTable columns={columns} rows={result.skipped} rowKey="row" empty={<EmptyState icon="check" title="No problems found" text="Every row can be imported." />} />
            </div>
          </Card>
        </>
      )}

      <Card padded={false}>
        <div className={s.footer}>
          <span className={s.note}><Icon name="info" size={16} />Nothing is saved until you import. Imported items arrive as Draft.</span>
          <div className={s.btns}>
            <Button to="/speakers">Cancel</Button>
            <Button variant="primary" loading={busy} disabled={!result || checking || sm.valid === 0} onClick={doImport}>Import {sm?.valid ?? ''} valid rows</Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

'use client';

import { useState } from 'react';
import { Banner, Button, Field, Icon, Modal, Radio, useToast } from '@/components/ui';
import { useSession } from '@/app/session';
import { formatNumber } from '@/lib/format';
import { reportsApi } from '../api';
import s from './ExportDialog.module.css';

const FORMATS = [
  { value: 'csv', label: 'CSV', hint: 'Comma-separated, opens anywhere' },
  // GAP: the backend only produces CSV files; xlsx and pdf are shown but not selectable.
  { value: 'xlsx', label: 'Excel (.xlsx)', hint: 'Not available yet', disabled: true },
  { value: 'pdf', label: 'PDF', hint: 'Not available yet', disabled: true },
];

/** DLG RP-03 Export report — format picker, scope facts, success toast. */
export default function ExportDialog({ open, onClose, report = 'Registrations', exportKind = 'registrations', maskedFields = 'Phone', rows = 2480 }) {
  const toast = useToast();
  const { event } = useSession();
  const [format, setFormat] = useState('csv');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setBusy(true); setError('');
    try {
      const rec = await reportsApi.export(event.id, exportKind, format);
      toast.success(rec?.status === 'ready' ? `${report} export ready and downloaded. The file expires in 24 h.` : `${report} export queued. The file expires in 24 h.`);
      onClose();
    } catch (e) {
      setError(e.status === 403 ? (e.message || 'You are not allowed to export this report.') : (e.message || 'Export failed'));
      toast.error(e.status === 403 ? 'No permission to export this report' : (e.message || 'Export failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={`Export ${report} report`}
      subtitle="Scoped to your role, masked and audited (OP-006). The file expires in 24 h."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={submit}>Export</Button></>}>
      {error && <Banner tone="error" className={s.err}>{error}</Banner>}
      <Field label="Format">
        {() => (
          <div className={s.formats} role="radiogroup" aria-label="Format">
            {FORMATS.map((f) => (
              <Radio key={f.value} name="export-format" className={`${s.opt} ${format === f.value ? s.on : ''}`} checked={format === f.value} disabled={f.disabled} onChange={() => setFormat(f.value)}
                label={<span className={s.optText}><b>{f.label}</b><small>{f.hint}</small></span>} />
            ))}
          </div>
        )}
      </Field>
      <dl className={s.facts}>
        <div><dt>Masked fields</dt><dd><Icon name="lock" size={14} />{maskedFields}</dd></div>
        <div><dt>Rows</dt><dd>{rows == null ? '—' : formatNumber(rows)}</dd></div>
      </dl>
    </Modal>
  );
}

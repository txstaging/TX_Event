'use client';

import { useEffect, useState } from 'react';
import { Avatar, Badge, Button, Card, DataTable, EmptyState, Modal, PageNumbers, SearchInput, Select, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { errorText } from '@/lib/formErrors';
import { adminApi } from './api';
import { RESULT_TONE } from './mock';
import AdminTabs from './components/AdminTabs';
import RowMenu from './components/RowMenu';
import s from './AuditPage.module.css';

const PAGE_SIZE = 10;

/** AU-01 Audit log (+ AU-02 entry modal). */
export default function AuditPage() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [actor, setActor] = useState('');
  const [range, setRange] = useState('30d');
  const [dq, setDq] = useState('');
  const [entry, setEntry] = useState(null);
  const [exporting, setExporting] = useState(false);
  useEffect(() => { const t = setTimeout(() => setDq(q), 300); return () => clearTimeout(t); }, [q]);
  const { data, loading, error, reload } = useAsync(() => adminApi.audit({ q: dq, action, actor, range, page, pageSize: PAGE_SIZE }), [dq, action, actor, range, page]);
  const { data: filters } = useAsync(() => adminApi.auditFilters(), []);
  const actions = filters?.actions ?? data?.actions ?? [];
  const actors = filters?.actors ?? [];
  const openEntry = async (r) => { setEntry(r); try { setEntry(await adminApi.auditEntry(r)); } catch { /* keep the list data */ } };
  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await adminApi.audit({ q: dq, action, actor, range, page: 1, pageSize: 100 });
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = [['When', 'Actor', 'Action', 'Object', 'Result'], ...res.rows.map((r) => [r.when ?? r.time, r.actor, r.action, r.object, r.result])].map((row) => row.map(esc).join(',')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = 'audit-log.csv'; a.click(); URL.revokeObjectURL(a.href);
      toast.success(`Exported ${res.rows.length} entries`);
    } catch (e) { toast.error(errorText(e, 'Could not export the audit log')); } finally { setExporting(false); }
  };

  const columns = [
    { key: 'time', header: 'Time', width: 90, render: (r) => <span className={s.time}>{r.time}</span> },
    { key: 'actor', header: 'Actor', width: 190, render: (r) => <span className={s.actor}><Avatar name={r.actor} size={32} /><b>{r.actor}</b></span> },
    { key: 'action', header: 'Action', width: 320, primary: true },
    { key: 'object', header: 'Object', width: 300, hideBelow: 'md' },
    { key: 'result', header: 'Result', width: 160, render: (r) => <Badge tone={RESULT_TONE[r.result]} dot>{r.result}</Badge> },
    { key: 'menu', header: '', width: 50, render: (r) => <RowMenu label={`Actions for entry ${r.id}`} items={[{ label: 'View entry', onClick: () => openEntry(r) }]} /> },
  ];

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Roles & Audit' }, { label: 'Audit log' }]} title="Roles & Audit"
        subtitle="Privileged changes, payment and refund actions, exports, failed access attempts and high-risk AI tool use (§10.1). Entries can’t be edited."
        actions={<Button loading={exporting} onClick={exportCsv}>Export…</Button>} />
      <AdminTabs />

      {error ? (
        error.status === 403
          ? <EmptyState icon="shield" title="No access to the audit log" text="Your role on this event does not include audit access." />
          : <EmptyState tone="error" icon="x-circle" title="Couldn’t load the audit log" text={errorText(error)} action={<Button onClick={reload}>Try again</Button>} />
      ) : (
        <Card padded={false}>
          <div className={s.toolbar}>
            <SearchInput className={s.search} value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search actor, object or ID…" aria-label="Search audit log" />
            <Select aria-label="Action" className={s.filter} value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }}
              options={[{ value: '', label: 'Action: All' }, ...actions.map((a) => (typeof a === 'string' ? { value: a, label: `Action: ${a}` } : { value: a.value, label: `Action: ${a.label}` }))]} />
            <Select aria-label="Actor" className={s.filter} value={actor} onChange={(e) => { setActor(e.target.value); setPage(1); }} options={[{ value: '', label: 'Actor: All' }, ...actors.map((a) => ({ value: a, label: `Actor: ${a}` }))]} />
            <Select aria-label="Date" className={s.filter} value={range} onChange={(e) => { setRange(e.target.value); setPage(1); }} options={[{ value: 'today', label: 'Date: Today' }, { value: '7d', label: 'Date: Last 7 days' }, { value: '30d', label: 'Date: Last 30 days' }, { value: 'all', label: 'Date: Any time' }]} />
          </div>
          <DataTable className={s.flat} columns={columns} rows={data?.rows} loading={loading} rowKey="id" onRowClick={openEntry} caption="Audit log"
            empty={<EmptyState icon="shield" title="No entries match" text="Try another search or filter." />} />
          <PageNumbers page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onChange={setPage} />
        </Card>
      )}

      <Modal open={!!entry} onClose={() => setEntry(null)} title={entry?.action} subtitle="Immutable entry" footer={<Button onClick={() => setEntry(null)}>Close</Button>}>
        {entry && (
          <dl className={s.detail}>
            {[['When', entry.when], ['Actor', entry.actorFull], ['Object', entry.objectFull], ['Before → after', entry.change], ['Correlation ID', entry.cid]].map(([k, v]) => (
              <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
            ))}
          </dl>
        )}
      </Modal>
    </>
  );
}

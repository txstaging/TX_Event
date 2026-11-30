'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, Card, DataTable, EmptyState, Icon, Pagination, SearchInput, Select, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { useAsync } from '@/lib/hooks';
import { checkinApi } from './api';
import { decisions, OVERRIDABLE } from './mock';
import CheckinTabs from './components/CheckinTabs';
import OverrideDialog from './components/OverrideDialog';
import s from './checkin.module.css';

const PAGE_SIZE = 25;

/** CI-02 Scan log — decision codes (+ CI-05 override dialog for overridable denied rows). */
export default function ScanLogPage() {
  const { event } = useSession();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [qLive, setQLive] = useState('');
  const [decision, setDecision] = useState('');
  const [zone, setZone] = useState('');
  const [source, setSource] = useState('');
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState(null);
  const [zones, setZones] = useState([]);
  const query = { q: q || undefined, decision: decision || undefined, zoneId: zone || undefined, source: source || undefined, page, pageSize: PAGE_SIZE };
  const { data, loading, error, reload } = useAsync(() => checkinApi.scans(event.id, query), [event.id, q, decision, zone, source, page]);
  useEffect(() => { checkinApi.zones(event.id).then(setZones).catch(() => setZones([])); }, [event.id]);
  useEffect(() => { const t = setTimeout(() => { setQ(qLive.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [qLive]);

  const rows = data?.items || [];
  const total = data?.meta?.total ?? rows.length;
  const overridden = new Set(rows.map((r) => r.overrideOfId).filter(Boolean));
  const reset = (set) => (v) => { set(v); setPage(1); };

  const exportLog = async () => {
    try {
      const all = await checkinApi.scans(event.id, { ...query, page: 1, pageSize: 100 });
      const csv = ['time,ticket,attendee,zone,device,actor,decision,source', ...all.items.map((r) => [r.time, r.ticket, r.attendee, r.zone, r.device, r.actor, decisions[r.decision]?.label ?? r.decision, r.source].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = 'scan-log.csv';
      a.click();
      URL.revokeObjectURL(a.href);
      toast.success(`Scan log exported (${all.items.length} of ${all.meta?.total ?? all.items.length} rows)`);
    } catch (e) { toast.error(e.message); }
  };

  const confirmOverride = async (reason) => {
    await checkinApi.overrideScan(event.id, { id: target.id, reason });
    toast.success(`Scan ${target.ticket} admitted by supervisor override`);
    setTarget(null);
    reload();
  };

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Check-in' }, { label: 'Scan log' }]} title="Check-in"
        subtitle="Every attempt is recorded with ticket, device, actor, zone and original scan time (CK-003, CK-006)."
        actions={<Button icon="dl" onClick={exportLog}>Export scan log…</Button>} />
      <CheckinTabs />
      <Card padded={false}>
        <div className={s.toolbar}>
          <SearchInput value={qLive} onChange={setQLive} placeholder="Search ticket ID or attendee…" />
          <Select aria-label="Decision" value={decision} onChange={(e) => reset(setDecision)(e.target.value)}
            options={[{ value: '', label: 'Decision: All' }, ...Object.entries(decisions).filter(([k]) => !['conflict', 'notEntitled'].includes(k)).map(([value, d]) => ({ value, label: d.label }))]} />
          <Select aria-label="Zone" value={zone} onChange={(e) => reset(setZone)(e.target.value)}
            options={[{ value: '', label: 'Zone: All' }, ...zones.map((z) => ({ value: z.id, label: z.label }))]} />
          <Select aria-label="Source" value={source} onChange={(e) => reset(setSource)(e.target.value)}
            options={[{ value: '', label: 'Source: All' }, 'Online', 'Offline']} />
        </div>
        {error?.status === 403 ? <EmptyState icon="shield" title="No access to the scan log" text="Your role cannot view check-in for this event." />
          : error ? <EmptyState tone="error" icon="shield" title="Could not load scans" text={error.message} action={<Button onClick={reload}>Try again</Button>} /> : (
          <DataTable className={s.flat} loading={loading} rows={rows} rowKey="id" caption="Scan log"
            empty={<EmptyState icon="search" title={q || decision || zone || source ? 'No scans match these filters' : 'No scans yet'} text={q || decision || zone || source ? undefined : 'Scans appear here as soon as devices start scanning.'} />}
            columns={[
              { key: 'time', header: 'Scan time', width: 110, render: (r) => <span className={s.num}>{r.time}</span> },
              { key: 'ticket', header: 'Ticket', width: 120, primary: true },
              { key: 'attendee', header: 'Attendee', width: 130 },
              { key: 'zone', header: 'Zone / session', width: 160, hideBelow: 'md' },
              { key: 'device', header: 'Device', width: 90, hideBelow: 'md' },
              { key: 'actor', header: 'Actor', width: 140, hideBelow: 'md' },
              { key: 'decision', header: 'Decision', width: 170, render: (r) => <Badge tone={decisions[r.decision]?.tone}>{decisions[r.decision]?.label ?? r.decision}</Badge> },
              { key: 'source', header: 'Source', width: 140, hideBelow: 'sm', render: (r) => (r.overrideOfId ? `${r.source} · override` : r.source) },
              { key: 'more', header: <span className="sr-only">Actions</span>, width: 50, render: (r) => (OVERRIDABLE.has(r.decision) && !r.official && !r.overrideOfId && !overridden.has(r.id)
                ? <button className={s.moreBtn} aria-label={`Override denied scan ${r.ticket}`} title="Override (supervisor)" onClick={() => setTarget(r)}><Icon name="more" size={18} /></button> : null) },
            ]} />
        )}
        <div className={s.pager}><Pagination page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} /></div>
      </Card>
      <OverrideDialog scan={target} onClose={() => setTarget(null)} onConfirm={confirmOverride} />
    </>
  );
}

'use client';

import { useEffect, useMemo, useState } from 'react';
import { Badge, Banner, Button, Card, DataTable, EmptyState, Field, Icon, Input, Modal, Pagination, SearchInput, Select, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { useAsync } from '@/lib/hooks';
import { checkinApi } from './api';
import CheckinTabs from './components/CheckinTabs';
import s from './checkin.module.css';

const PAGE_SIZE = 10;
const STATUS_TONE = { Online: 'success', Offline: 'error', 'Needs attention': 'warning', 'Not assigned': 'neutral', Revoked: 'neutral' };
const FIELD_OF = { zoneId: 'zoneId', sessionId: 'zoneId', staffUserId: 'staffId', label: 'label' };
const blank = (d) => ({ id: d?.id || null, label: d?.label || '', zoneId: d?.zoneId || '', staffId: d?.staffId || '', errors: {}, failure: null });

/** CI-03 Devices & zone assignment. */
export default function DevicesPage() {
  const { event } = useSession();
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => checkinApi.devices(event.id), [event.id]);
  const [q, setQ] = useState('');
  const [zone, setZone] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(null); // { id?, label, zoneId, staffId, errors, failure }
  const [busy, setBusy] = useState(false);
  const [zones, setZones] = useState([]);
  const [staff, setStaff] = useState([]);
  useEffect(() => {
    checkinApi.zones(event.id).then(setZones).catch(() => setZones([]));
    checkinApi.staff(event.id).then(setStaff).catch(() => setStaff([]));
  }, [event.id]);

  const rows = useMemo(() => (data || []).filter((d) =>
    (!q || `${d.label} ${d.staff || ''}`.toLowerCase().includes(q.toLowerCase())) && (!zone || d.zoneId === zone) && (!status || d.status === status)), [data, q, zone, status]);
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const reset = (set) => (v) => { set(v); setPage(1); };
  const queuedDevices = (data || []).filter((d) => d.queued > 0 && d.status !== 'Online');
  const unassigned = (data || []).filter((d) => d.status === 'Not assigned');

  const save = async () => {
    const errors = {};
    if (!form.label.trim()) errors.label = 'Enter a device ID.';
    if (!form.zoneId) errors.zoneId = 'Choose an authorized zone or session (CK-001).';
    if (Object.keys(errors).length) return setForm({ ...form, errors, failure: null });
    setBusy(true);
    try {
      await checkinApi.assignDevice(event.id, { ...form, label: form.label.trim() });
      toast.success(`Device ${form.label.trim()} ${form.id ? 'updated' : 'assigned'}`);
      setForm(null);
      reload();
    } catch (err) {
      const fields = {};
      let other = null;
      (err.status === 422 && Array.isArray(err.details) ? err.details : []).forEach((d) => {
        const key = FIELD_OF[String(d.field).split('.')[0]];
        if (key) fields[key] = d.message; else other = other || d.message;
      });
      if (err.code === 'DEVICE_LABEL_TAKEN') fields.label = err.message;
      const failure = err.status === 403 ? 'You do not have permission to assign devices.' : Object.keys(fields).length ? null : (other || err.message);
      setForm({ ...form, errors: fields, failure });
    } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Check-in' }, { label: 'Devices & assignment' }]} title="Check-in"
        subtitle="Devices must be assigned to this event and an authorized zone or session before they can scan (CK-001)."
        actions={<Button variant="primary" icon="plus" onClick={() => setForm(blank())}>Assign device</Button>} />
      <CheckinTabs />
      <Card padded={false}>
        <div className={s.toolbar}>
          <SearchInput value={q} onChange={reset(setQ)} placeholder="Search device or staff…" />
          <Select aria-label="Zone" value={zone} onChange={(e) => reset(setZone)(e.target.value)} options={[{ value: '', label: 'Zone: All' }, ...zones.map((z) => ({ value: z.id, label: z.name }))]} />
          <Select aria-label="Status" value={status} onChange={(e) => reset(setStatus)(e.target.value)} options={[{ value: '', label: 'Status: All' }, 'Online', 'Offline', 'Needs attention', 'Not assigned', 'Revoked']} />
        </div>
        {error?.status === 403 ? <EmptyState icon="shield" title="No access to devices" text="Your role cannot view check-in devices for this event." />
          : error ? <EmptyState tone="error" icon="shield" title="Could not load devices" text={error.message} action={<Button onClick={reload}>Try again</Button>} /> : (
            <DataTable className={s.flat} loading={loading} rows={pageRows} rowKey="id" caption="Devices"
              empty={<EmptyState icon="scan" title={data?.length ? 'No devices match these filters' : 'No devices yet'} text={data?.length ? undefined : 'Assign a scanner device to a zone to start checking attendees in.'} />}
              columns={[
                { key: 'label', header: 'Device', width: 100, primary: true },
                { key: 'zone', header: 'Assigned zone / session', width: 230, render: (r) => r.zone || <span className={s.muted}>Not assigned</span> },
                { key: 'staff', header: 'Staff', width: 160, hideBelow: 'sm', render: (r) => r.staff || '—' },
                { key: 'bundle', header: 'Offline bundle', width: 190, hideBelow: 'md', render: (r) => (r.bundle ? <Badge tone={r.bundle.tone}>{r.bundle.text}</Badge> : '—') },
                { key: 'queued', header: 'Queued', width: 100, hideBelow: 'md', render: (r) => r.queued ?? '—' },
                { key: 'status', header: 'Status', width: 150, render: (r) => <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge> },
                { key: 'more', header: <span className="sr-only">Actions</span>, width: 50, render: (r) => (r.revoked ? null : (
                  <button className={s.moreBtn} aria-label={`Reassign device ${r.label}`} onClick={() => setForm(blank(r))}><Icon name="more" size={18} /></button>)) },
              ]} />
          )}
        <div className={s.pager}><Pagination page={page} pageSize={PAGE_SIZE} total={rows.length} onChange={setPage} /></div>
      </Card>

      {(queuedDevices.length > 0 || unassigned.length > 0) && (
        <div className={s.alerts}>
          {queuedDevices.map((d) => (
            <Banner key={d.id} tone="warning" title={`Gate ${d.label} is ${d.status === 'Offline' ? 'offline' : 'in need of attention'}`}>
              {d.queued} scan{d.queued === 1 ? ' is' : 's are'} queued locally. They sync automatically when the device reconnects{d.bundle ? `; offline bundle: ${d.bundle.text.toLowerCase()}` : ''}.
            </Banner>
          ))}
          {unassigned.length > 0 && (
            <Banner tone="info" icon="info" title="Unassigned devices cannot scan">
              {unassigned.map((d) => d.label).join(', ')} {unassigned.length === 1 ? 'has' : 'have'} no zone yet — assign {unassigned.length === 1 ? 'it' : 'them'} before opening the gate.
            </Banner>
          )}
        </div>
      )}

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? 'Reassign device' : 'Assign device'} subtitle="Only authorized zones and sessions of this event are listed."
        footer={<><Button onClick={() => setForm(null)}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save assignment</Button></>}>
        {form && (
          <div className="stack" style={{ gap: 16 }}>
            {form.failure && <Banner tone="error" title="Assignment not saved">{form.failure}</Banner>}
            <Field label="Device ID" required error={form.errors.label}>
              {(p) => <Input {...p} invalid={!!form.errors.label} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="e.g. A-06" maxLength={40} />}
            </Field>
            <Field label="Zone / session" required error={form.errors.zoneId}>
              {(p) => <Select {...p} invalid={!!form.errors.zoneId} value={form.zoneId} onChange={(e) => setForm({ ...form, zoneId: e.target.value })} placeholder="Select zone" options={zones.map((z) => ({ value: z.id, label: z.name }))} />}
            </Field>
            <Field label="Staff" error={form.errors.staffId} hint={staff.length ? undefined : 'No gate staff available to assign.'}>
              {(p) => <Select {...p} invalid={!!form.errors.staffId} value={form.staffId} onChange={(e) => setForm({ ...form, staffId: e.target.value })} placeholder="Unassigned" options={staff.map((u) => ({ value: u.id, label: u.name }))} />}
            </Field>
          </div>
        )}
      </Modal>
    </>
  );
}

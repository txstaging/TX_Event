'use client';

import { useState } from 'react';
import { Badge, Banner, Button, Card, ConfirmDialog, DataTable, EmptyState, Field, Select, Skeleton, Textarea, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { useAsync } from '@/lib/hooks';
import { checkinApi } from './api';
import CheckinTabs from './components/CheckinTabs';
import s from './checkin.module.css';

/** CI-04 Offline sync & conflicts. */
export default function SyncPage() {
  const { event } = useSession();
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => checkinApi.sync(event.id), [event.id]);
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [resolution, setResolution] = useState('accepted');
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState(null);

  const openTarget = (c) => { setTarget(c); setResolution('accepted'); setNote(''); setFailure(null); };
  const resolve = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await checkinApi.resolveConflict(event.id, target.id, { resolution, note });
      toast.success(`Conflict for ${target.ticket} ${resolution === 'dismissed' ? 'dismissed' : 'resolved'}`);
      setTarget(null);
      reload();
    } catch (err) {
      if (err.status === 403) setFailure('Only a supervisor can resolve conflicts.');
      else if (err.status === 409) { setFailure(err.message); reload(); } else setFailure(err.message || 'Could not resolve the conflict. Try again.');
    } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Check-in' }, { label: 'Offline sync & conflicts' }]} title="Check-in"
        subtitle="Offline scans sync with idempotency IDs. Conflicts are kept for review; only one official admission exists per ticket (CK-006, UAT-07)." />
      <CheckinTabs />
      {error?.status === 403 && <EmptyState icon="shield" title="No access to offline sync" text="Your role cannot view check-in for this event." />}
      {error && error.status !== 403 && <EmptyState tone="error" icon="shield" title="Could not load sync data" text={error.message} action={<Button onClick={reload}>Try again</Button>} />}
      {!error && (
        <>
          <Card title={`Conflicts to review (${data?.conflicts.length ?? 0})`} subtitle="§9.2 offline scan: queued_local › received › admitted / conflict / denied" padded={false}>
            {loading ? <Skeleton height={160} /> : (
              <DataTable className={s.flat} rows={data.conflicts} rowKey="id" caption="Conflicts"
                empty={<EmptyState icon="check" title="No conflicts to review" text="Offline scans synced without conflicts." />}
                columns={[
                  { key: 'ticket', header: 'Ticket', width: 130, primary: true },
                  { key: 'text', header: 'Conflict', width: 330 },
                  { key: 'devices', header: 'Devices', width: 130, hideBelow: 'sm' },
                  { key: 'times', header: 'Original times', width: 150, hideBelow: 'md' },
                  { key: 'status', header: 'Status', width: 140, render: (r) => <Badge tone="warning">{r.status}</Badge> },
                  { key: 'action', header: 'Action', render: (r) => <button className={s.link} onClick={() => openTarget(r)}>Review</button> },
                ]} />
            )}
          </Card>
          <Card title="Sync batches" subtitle="Idempotent — re-sent batches don’t create duplicates (CK-006)" padded={false}>
            {loading ? <Skeleton height={140} /> : (
              <DataTable className={s.flat} rows={data.batches} rowKey="id" caption="Sync batches" empty={<EmptyState icon="wifi" title="No sync batches yet" text="Batches appear when scanner devices upload offline scans." />} columns={[
                { key: 'id', header: 'Batch', width: 140, primary: true },
                { key: 'device', header: 'Device', width: 130 },
                { key: 'scans', header: 'Scans', width: 110 },
                { key: 'received', header: 'Received', width: 130 },
                { key: 'result', header: 'Result' },
              ]} />
            )}
          </Card>
        </>
      )}
      <ConfirmDialog open={!!target} onClose={() => setTarget(null)} onConfirm={resolve} loading={busy}
        title="Resolve conflict" confirmLabel={resolution === 'dismissed' ? 'Dismiss conflict' : resolution === 'rejected' ? 'Reject scans' : 'Keep first admission'}>
        {target && (
          <>
            <dl className={s.facts}>
              <dt>Ticket</dt><dd>{target.ticket}</dd>
              <dt>Conflict</dt><dd>{target.text}</dd>
              <dt>Devices</dt><dd>{target.devices}</dd>
              <dt>Original times</dt><dd>{target.times}</dd>
            </dl>
            <p>The earliest scan stays the official admission; the others are kept in the scan log as conflicts.</p>
            {failure && <Banner tone="error" title="Conflict not resolved">{failure}</Banner>}
            <div className="stack" style={{ gap: 12, marginTop: 12 }}>
              <Field label="Resolution">
                {(p) => <Select {...p} value={resolution} onChange={(e) => setResolution(e.target.value)} options={[{ value: 'accepted', label: 'Accept — keep the first admission' }, { value: 'rejected', label: 'Reject — the later scans are invalid' }, { value: 'dismissed', label: 'Dismiss — no action needed' }]} />}
              </Field>
              <Field label="Note" hint="Optional, recorded in the audit log.">{(p) => <Textarea {...p} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
            </div>
          </>
        )}
      </ConfirmDialog>
    </>
  );
}

'use client';

import { useState } from 'react';
import { Badge, Banner, Button, Card, DataTable, EmptyState } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { agendaApi } from './api';
import AddReferenceModal from './components/AddReferenceModal';
import s from './SetupPage.module.css';

/** AG-02 Tracks, rooms & session types (reference data). */
export default function SetupPage() {
  const { data, loading, error, reload } = useAsync(() => agendaApi.overview(), []);
  const venues = useAsync(() => agendaApi.venues(), []);
  const [adding, setAdding] = useState(null); // 'tracks' | 'rooms' | 'types'

  if (error) return error.status === 403 ? <EmptyState icon="shield" title="No access" text="Your role cannot view the agenda." /> : <EmptyState tone="error" icon="shield" title="Could not load reference data" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  const busy = loading || !data;

  const add = (kind, label) => <Button icon="plus" onClick={() => setAdding(kind)}>{label}</Button>;
  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Agenda & Sessions', to: '/agenda' }, { label: 'Tracks, rooms & types' }]} title="Tracks, rooms & session types"
        subtitle="Reference data used by sessions. Rooms belong to venue zones (EV-001)." />
      <div className="grid-3">
        <Card padded={false} title={<span className={s.t}>Tracks</span>} subtitle={`${data?.tracks.length ?? 0} tracks · bilingual names`} action={add('tracks', 'Add track')}>
          <DataTable className={s.flat} loading={busy} rowKey="id" rows={data?.tracks} columns={[
            { key: 'name', header: 'Track', primary: true },
            { key: 'sessions', header: 'Sessions', width: 100 },
          ]} />
        </Card>
        <Card padded={false} title="Rooms" subtitle={`${data?.rooms.length ?? 0} rooms${venues.data ? ` in ${venues.data.length} venue${venues.data.length === 1 ? '' : 's'}` : ''}`} action={add('rooms', 'Add room')}>
          <DataTable className={s.flat} loading={busy} rowKey="id" rows={data?.rooms} columns={[
            { key: 'name', header: 'Room', primary: true, width: 104 },
            { key: 'zone', header: 'Zone', width: 140 },
            { key: 'cap', header: 'Cap.', width: 80 },
          ]} />
        </Card>
        <Card padded={false} title="Session types" subtitle="Used for filters (AG-002)" action={add('types', 'Add type')}>
          <DataTable className={s.flat} loading={busy} rowKey="id" rows={data?.types} columns={[
            { key: 'name', header: 'Type', primary: true, width: 164 },
            { key: 'rule', header: 'Default rule', render: (r) => <Badge tone={r.tone}>{r.rule}</Badge> },
          ]} />
        </Card>
      </div>
      <Banner tone="warning" icon="warn" title="Deleting a track or room that has sessions is blocked">Reassign its sessions first. Renaming is allowed at any time and updates the grid, the sessions list and the mobile app.</Banner>
      <AddReferenceModal kind={adding} venues={venues.data} onClose={() => setAdding(null)} onAdded={() => { setAdding(null); reload(); }} />
    </>
  );
}

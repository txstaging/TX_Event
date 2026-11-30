'use client';

import { useState } from 'react';
import { Button, Card, EmptyState, Skeleton, Tabs } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync, useMediaQuery } from '@/lib/hooks';
import { agendaApi } from './api';
import AgendaGrid, { GridLegend } from './components/AgendaGrid';
import DayList from './components/DayList';
import SessionFilters, { applyFilters, EMPTY_FILTERS } from './components/SessionFilters';
import s from './AgendaPage.module.css';

/** AG-01 Agenda — day × room grid (list-by-day below 720px). */
export default function AgendaPage() {
  const { data, loading, error, reload } = useAsync(() => agendaApi.overview(), []);
  const [pickedDay, setDay] = useState(null);
  const day = pickedDay || data?.days[0]?.value;
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const small = useMediaQuery('(max-width: 720px)');

  const header = (
    <PageHeader breadcrumb={[{ label: 'Event setup' }, { label: 'Agenda & Sessions' }]} title="Agenda"
      subtitle={data ? `${data.summary} · times in ${data.timezone}` : 'Loading…'}
      actions={<><Button to="/agenda/sessions">Sessions list</Button><Button to="/agenda/setup">Tracks & rooms</Button><Button variant="primary" icon="plus" to="/agenda/sessions/new">Create session</Button></>} />
  );
  if (error) return <>{header}{error.status === 403 ? <EmptyState icon="shield" title="No access" text="Your role cannot view the agenda." /> : <EmptyState tone="error" icon="shield" title="Could not load the agenda" text={error.message} action={<Button onClick={reload}>Try again</Button>} />}</>;
  const sessions = data ? applyFilters(data.sessions.filter((x) => x.day === day), filters) : [];

  return (
    <>
      {header}
      {data && data.days.length > 0 && <Tabs items={data.days.map((d) => ({ value: d.value, label: d.label }))} value={day} onChange={setDay} />}
      <Card className={s.card}>
        {!data || loading ? <Skeleton height={420} radius={12} /> : (
          <>
            <SessionFilters value={filters} onChange={setFilters} tracks={data.tracks} types={data.types} />
            {data.rooms.length === 0 ? <EmptyState icon="cal" title="No rooms yet" text="Add rooms before scheduling sessions." action={<Button to="/agenda/setup">Add rooms</Button>} /> : (
            <div className={s.body}>
              {small ? <DayList rooms={data.rooms} sessions={sessions} /> : <AgendaGrid rooms={data.rooms} sessions={sessions} />}
            </div>
            )}
            {!small && <GridLegend />}
          </>
        )}
      </Card>
    </>
  );
}

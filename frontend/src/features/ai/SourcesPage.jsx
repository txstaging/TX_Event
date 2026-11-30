'use client';

import { useMemo, useState } from 'react';
import { Badge, Card, DataTable, EmptyState, Select, SearchInput, Toggle, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { aiApi } from './api';
import { errorText } from './errors';
import AsyncView from './components/AsyncView';
import SubNav, { COPILOT_TABS } from './components/SubNav';
import s from './ai.module.css';

/** AIC-02 Knowledge sources. */
export default function SourcesPage() {
  return (
    <div className={s.page}>
      <PageHeader title="Knowledge sources" breadcrumb={[{ label: 'AI Copilot', to: '/ai/copilot' }, { label: 'Knowledge sources' }]}
        subtitle="Choose which published content the Copilot can use, and how fresh it must be (AIC-010). Drafts and unpublished items are never used." />
      <SubNav items={COPILOT_TABS} label="AI Copilot sections" />
      <AsyncView load="sources">{(rows) => <Table initial={rows} />}</AsyncView>
    </div>
  );
}

function Table({ initial }) {
  const toast = useToast();
  const { event } = useSession();
  const [rows, setRows] = useState(initial);
  const [q, setQ] = useState('');
  const [inc, setInc] = useState('All');
  const [type, setType] = useState('All');
  const [fresh, setFresh] = useState('Any');
  const shown = useMemo(() => rows.filter((r) =>
    r.name.toLowerCase().includes(q.toLowerCase())
    && (inc === 'All' || (inc === 'On') === r.included)
    && (type === 'All' || r.type === type)
    && (fresh === 'Any' || r.rule.toLowerCase().includes(fresh.toLowerCase()))), [rows, q, inc, type, fresh]);

  const flip = async (r, on) => {
    setRows((all) => all.map((x) => (x.id === r.id ? { ...x, included: on } : x)));
    try { await aiApi.setSourceIncluded(event.id, r.id, on); toast.success(`${r.name} ${on ? 'included' : 'excluded'}`); }
    catch (e) { setRows((all) => all.map((x) => (x.id === r.id ? { ...x, included: !on } : x))); toast.error(e.status === 403 ? 'You don’t have permission to change sources' : errorText(e)); }
  };

  return (
    <>
      <div className={s.toolbar}>
        <SearchInput value={q} onChange={setQ} placeholder="Search sources…" />
        <Select aria-label="Included" value={inc} onChange={(e) => setInc(e.target.value)} options={[{ value: 'All', label: 'Included: All' }, { value: 'On', label: 'Included: On' }, { value: 'Off', label: 'Included: Off' }]} />
        <Select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} options={[{ value: 'All', label: 'Type: All' }, { value: 'Text', label: 'Type: Text' }, { value: 'API', label: 'Type: API' }]} />
        <Select aria-label="Freshness" value={fresh} onChange={(e) => setFresh(e.target.value)} options={[{ value: 'Any', label: 'Freshness: Any' }, { value: 'Live', label: 'Freshness: Live' }, { value: 'Re-check', label: 'Freshness: Re-check' }]} />
      </div>
      <Card padded={false}>
        <DataTable className={s.flat} rowKey="id" caption="Knowledge sources" rows={shown} empty={<EmptyState icon="search" title="No sources match" text="Clear the search or filters." />} columns={[
          { key: 'name', header: 'Source', primary: true, render: (r) => <div><b>{r.name}</b><div className={s.muted}>{r.use}</div></div> },
          { key: 'type', header: 'Type', hideBelow: 'sm', render: (r) => <Badge tone={r.type === 'API' ? 'purple' : 'neutral'}>{r.type}</Badge> },
          { key: 'items', header: 'Items', align: 'right', hideBelow: 'sm', render: (r) => <span className={s.num}>{r.items}</span> },
          { key: 'verified', header: 'Last verified', hideBelow: 'md' },
          { key: 'rule', header: 'Freshness rule', hideBelow: 'md' },
          { key: 'included', header: 'Included', render: (r) => <Toggle checked={r.included} disabled={r.locked} onChange={(on) => flip(r, on)} label={<span className="sr-only">Include {r.name}</span>} /> },
          { key: 'status', header: 'Status', render: (r) => <Badge tone={r.included ? 'success' : 'neutral'} dot>{r.locked ? 'Always live' : r.included ? 'On' : 'Off'}</Badge> },
        ]} />
      </Card>
    </>
  );
}

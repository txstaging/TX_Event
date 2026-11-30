'use client';

import { useMemo, useState } from 'react';
import { Badge, Banner, Card, DataTable, EmptyState, PageNumbers, Select, SearchInput } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import AsyncView from './components/AsyncView';
import SubNav, { COPILOT_TABS } from './components/SubNav';
import s from './ai.module.css';

const TONE = { Grounded: 'success', Partial: 'warning', Unsupported: 'error' };
const PAGE_SIZE = 20;
const FALLBACKS = [['', 'Fallback: Any'], ['no_source', 'Fallback: No source'], ['timeout', 'Fallback: Timeout'], ['provider_error', 'Fallback: Provider error'], ['budget', 'Fallback: Budget'], ['rate_limit', 'Fallback: Rate limit'], ['policy_conflict', 'Fallback: Policy conflict']];

/** AIC-05 Diagnostics log — no transcripts. */
export default function DiagnosticsPage() {
  const [q, setQ] = useState('');
  const [conf, setConf] = useState('');
  const [lang, setLang] = useState('');
  const [fb, setFb] = useState('');
  const [page, setPage] = useState(1);
  const reset = (fn) => (v) => { fn(v); setPage(1); };
  const params = useMemo(() => ({ page, pageSize: PAGE_SIZE, confidence: conf || undefined, language: lang || undefined, fallback: fb || undefined }), [page, conf, lang, fb]);
  return (
    <div className={s.page}>
      <PageHeader title="Diagnostics" breadcrumb={[{ label: 'AI Copilot', to: '/ai/copilot' }, { label: 'Diagnostics' }]}
        subtitle="Per-answer diagnostics for quality and cost: model version, sources, tools, latency (AIC-011). Question and answer text are not shown by default (OP-009). Kept for 30 days." />
      <SubNav items={COPILOT_TABS} label="AI Copilot sections" />
      <Banner tone="info" icon="lock">Transcripts are not stored or shown. Only identifiers, sources, tools and timings are kept.</Banner>
      <div className={s.toolbar}>
        <SearchInput value={q} onChange={setQ} placeholder="Search query ID or source ID…" />
        <Select aria-label="Confidence" value={conf} onChange={(e) => reset(setConf)(e.target.value)} options={[{ value: '', label: 'Confidence: All' }, 'Grounded', 'Partial', 'Unsupported']} />
        <Select aria-label="Language" value={lang} onChange={(e) => reset(setLang)(e.target.value)} options={[{ value: '', label: 'Language: Any' }, 'EN', 'AR']} />
        <Select aria-label="Fallback" value={fb} onChange={(e) => reset(setFb)(e.target.value)} options={FALLBACKS.map(([value, label]) => ({ value, label }))} />
      </div>
      <AsyncView load="diagnostics" params={params}>{(d) => <Log data={d} q={q} page={page} setPage={setPage} filtered={!!(conf || lang || fb)} />}</AsyncView>
    </div>
  );
}

function Log({ data, q, page, setPage, filtered }) {
  const shown = useMemo(() => data.rows.filter((r) => (r.id + r.sources).toLowerCase().includes(q.toLowerCase())), [data.rows, q]);
  return (
    <Card padded={false}>
      <DataTable className={s.flat} rowKey="id" caption="Copilot diagnostics" rows={shown}
        empty={<EmptyState icon="help" title={filtered || q ? 'No answers match' : 'No Copilot questions yet'} text={filtered || q ? 'Clear the filters or the search.' : 'Diagnostics appear here once attendees start asking the Copilot questions.'} />}
        columns={[
          { key: 'id', header: 'Query ID', primary: true },
          { key: 'time', header: 'Time' },
          { key: 'lang', header: 'Lang.', hideBelow: 'sm' },
          { key: 'confidence', header: 'Confidence', render: (r) => <Badge tone={TONE[r.confidence]} dot>{r.confidence}</Badge> },
          { key: 'sources', header: 'Sources cited', hideBelow: 'md' },
          { key: 'tools', header: 'Tools (read-only)', hideBelow: 'md' },
          { key: 'model', header: 'Model', hideBelow: 'sm' },
          { key: 'latency', header: 'Latency', align: 'right' },
          { key: 'rating', header: 'Rating', align: 'center', hideBelow: 'sm' },
        ]} />
      {data.total > 0 && <PageNumbers page={page} pageSize={PAGE_SIZE} total={data.total} onChange={setPage} />}
    </Card>
  );
}

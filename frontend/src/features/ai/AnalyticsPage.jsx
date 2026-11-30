'use client';

import { Card, DataTable, StatCard } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { formatNumber } from '@/lib/format';
import AsyncView from './components/AsyncView';
import SubNav, { MATCH_TABS } from './components/SubNav';
import s from './ai.module.css';

/** AIM-03 Matchmaking analytics (aggregated only). */
export default function AnalyticsPage() {
  return (
    <div className={s.page}>
      <PageHeader title="Matchmaking analytics" breadcrumb={[{ label: 'AI Matchmaking', to: '/ai/matchmaking' }, { label: 'Analytics' }]}
        subtitle="Aggregated only — no message content or individual match inputs (AIM-012, OP-009)." />
      <SubNav items={MATCH_TABS} label="AI Matchmaking sections" />
      <AsyncView load="analytics">{(d) => (
        <>
          <div className={s.kpis}>{d.kpis.map(({ key, ...k }) => <StatCard key={key} {...k} />)}</div>
          <Card title="Reason categories" subtitle="Which reasons lead to accepted meetings (AIM-012)" padded={false}>
            <DataTable className={s.flat} rowKey="id" caption="Reason categories" rows={d.reasons} columns={[
              { key: 'name', header: 'Reason category', primary: true },
              { key: 'shown', header: 'Shown', align: 'right', render: (r) => <span className={s.num}>{formatNumber(r.shown)}</span> },
              { key: 'requests', header: 'Requests', align: 'right', render: (r) => <span className={s.num}>{r.requests}</span> },
              { key: 'accepted', header: 'Accepted', align: 'right', render: (r) => <span className={s.num}>{r.accepted} · {r.pct}%</span> },
            ]} />
          </Card>
        </>
      )}</AsyncView>
    </div>
  );
}

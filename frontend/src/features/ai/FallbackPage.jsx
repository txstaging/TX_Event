'use client';

import { Card, DataTable, Icon } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import AsyncView from './components/AsyncView';
import SubNav, { COPILOT_TABS } from './components/SubNav';
import s from './ai.module.css';

/** AIC-04 Fallback & handoff — Help page. */
export default function FallbackPage() {
  return (
    <div className={s.page}>
      <PageHeader title="Fallback & handoff" breadcrumb={[{ label: 'AI Copilot', to: '/ai/copilot' }, { label: 'Fallback & handoff' }]}
        subtitle="What attendees see when the Copilot can’t give a reliable answer, or when the AI service is unavailable (AIC-007, AIC-012, §7.2)." />
      <SubNav items={COPILOT_TABS} label="AI Copilot sections" />
      <AsyncView load="fallback">{(d) => (
        <div className="grid-2">
          <Card title="No reliable answer" subtitle="Confidence = unsupported (§7.2) → Help page (DEC-M8-02)"
            >
            <ul className={s.locked}>
              <li><Icon name="help" size={16} />Attendee sees a short “I couldn’t find a reliable answer” message. They are sent to: {d.noAnswer ? d.noAnswer.gets : 'the Help page'}{d.helpPageUrl ? <> (<code>{d.helpPageUrl}</code>)</> : null}. Served {d.noAnswer?.served ?? 0} time(s).</li>
              <li><Icon name="check" size={16} />The question is logged (diagnostics only, no transcript) so the FAQ can be improved.</li>
            </ul>
          </Card>
          <Card title="Limits">
            <dl className={s.kv}>
              <div><dt>Timeout after</dt><dd>{d.timeout}</dd></div>
              <div><dt>Rate limit per person</dt><dd style={{ fontSize: 15 }}>{d.rate}</dd></div>
            </dl>
          </Card>
          <Card title="When the AI service fails" subtitle="AIC-012 · UAT-20 · UAT-24" padded={false} style={{ gridColumn: "1 / -1" }}>
            <DataTable className={s.flat} rowKey="id" caption="Failure situations" rows={d.situations} columns={[
              { key: 'situation', header: 'Situation', primary: true },
              { key: 'gets', header: 'What attendees get' },
              ...(d.situations.some((x) => x.served != null) ? [{ key: 'served', header: 'Times served', align: 'right', render: (r) => <span className={s.num}>{r.served}</span> }] : []),
            ]} />
          </Card>
        </div>
      )}</AsyncView>
    </div>
  );
}

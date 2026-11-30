'use client';

import { useState } from 'react';
import { Banner, Button, Card, Icon, Input, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { aiApi } from './api';
import { errorText, fieldErrors } from './errors';
import AsyncView from './components/AsyncView';
import SubNav, { MATCH_TABS } from './components/SubNav';
import s from './ai.module.css';
import w from './WeightsPage.module.css';

/** AIM-02 Ranking weights (validation) — weights must total 100. */
export default function WeightsPage() {
  return (
    <div className={s.page}>
      <PageHeader title="Ranking weights" breadcrumb={[{ label: 'AI Matchmaking', to: '/ai/matchmaking' }, { label: 'Ranking weights' }]}
        subtitle="Draft default weights from SRS §7.3 — not trained or validated. Adjust within policy; total must be 100." />
      <SubNav items={MATCH_TABS} label="AI Matchmaking sections" />
      <AsyncView load="weights">{(d) => <Editor data={d} />}</AsyncView>
    </div>
  );
}

function Editor({ data }) {
  const toast = useToast();
  const { event } = useSession();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [vals, setVals] = useState(() => Object.fromEntries(data.factors.map((f) => [f.id, String(f.value)])));
  const total = data.factors.reduce((a, f) => a + (Number(vals[f.id]) || 0), 0);
  const bad = data.factors.some((f) => vals[f.id] === '' || Number(vals[f.id]) < 0 || Number(vals[f.id]) > 100);
  const off = total !== 100;
  const reset = () => setVals(Object.fromEntries(data.factors.map((f) => [f.id, String(f.def)])));

  const save = async () => {
    setBusy(true); setErr('');
    try { await aiApi.saveWeights(event.id, Object.fromEntries(data.factors.map((f) => [f.id, Number(vals[f.id])]))); toast.success('Ranking weights saved'); }
    catch (e) { setErr(e.status === 403 ? 'You don’t have permission to change ranking weights.' : (Object.values(fieldErrors(e))[0] || errorText(e))); }
    finally { setBusy(false); }
  };

  return (
    <>
      {err && <Banner tone="error" icon="x-circle" title="Couldn’t save the weights">{err}</Banner>}
      {off && <Banner tone="error" title={`Weights total ${total}, not 100`}>{total > 100 ? `Remove ${total - 100}` : `Add ${100 - total}`} point{Math.abs(100 - total) === 1 ? '' : 's'} across the factors to save.</Banner>}
      <div className="grid-main-side">
        <Card title="Relevance score (0–100)" subtitle="Applied only after hard eligibility filtering (§7.3)" padded={false}
          action={<Button size="sm" onClick={reset}>Reset to SRS default</Button>}>
          <div className={w.table} role="table" aria-label="Ranking weights">
            <div className={w.head} role="row"><span>Factor</span><span>SRS default</span><span>This event</span><span className={w.reasonCol}>Example reason label</span></div>
            {data.factors.map((f) => (
              <div className={w.row} role="row" key={f.id}>
                <b>{f.name}</b>
                <span className={w.def} data-label="SRS default">{f.def}</span>
                <span data-label="This event"><Input type="number" min="0" max="100" aria-label={`${f.name} weight`} className={w.input} value={vals[f.id]} invalid={off}
                  onChange={(e) => setVals((v) => ({ ...v, [f.id]: e.target.value }))} /></span>
                <span className={`${w.reasonCol} ${s.muted}`}>{f.reason}</span>
              </div>
            ))}
            <div className={`${w.row} ${w.total} ${off ? w.totalBad : ''}`} role="row">
              <b>Total</b><span className={w.def}>100</span>
              <span className={w.sum} aria-live="polite">{total}{off && <i> must be 100</i>}</span>
              <span className={w.reasonCol} />
            </div>
          </div>
          <div className={w.foot}>
            <Button variant="primary" disabled={off || bad} loading={busy} onClick={save}>Save weights</Button>
          </div>
        </Card>
        <div className="stack">
          <Card title="Never used for ranking" subtitle="§7.3 · §10.2">
            <ul className={s.locked}>{data.never.map((t) => <li key={t}><Icon name="lock" size={16} />{t}</li>)}</ul>
          </Card>
          <Card title="Diversity" subtitle="§7.3">
            <p className={s.muted} style={{ fontSize: 13.5 }}><b>Rule</b> — {data.diversity || 'Basic recency / diversity — prevents identical high-score flooding'}</p>
          </Card>
        </div>
      </div>
    </>
  );
}

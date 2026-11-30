'use client';

import { useState } from 'react';
import { Badge, Banner, Button, Card, Field, Icon, Input, Modal, ConfirmDialog, ProgressBar, StatCard, Toggle, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { formatNumber } from '@/lib/format';
import { useSession } from '@/app/session';
import { errorText, fieldErrors } from './errors';
import { aiApi } from './api';
import AsyncView from './components/AsyncView';
import SubNav, { COPILOT_TABS } from './components/SubNav';
import s from './ai.module.css';

const egp = (n) => `EGP ${formatNumber(n)}`;

/** AIC-01 Copilot status & guardrails (+ DLG AIC-01a budget request, AIC-01c turn off). */
export default function CopilotPage() {
  const { event } = useSession();
  return (
    <div className={s.page}>
      <PageHeader title="AI Copilot" breadcrumb={[{ label: 'Engagement & AI' }, { label: 'AI Copilot' }]}
        subtitle={`In-app assistant for ${event?.name || 'this event'}. Answers only from published, event-scoped content with source links (AIC-002, AIC-003).`} />
      <SubNav items={COPILOT_TABS} label="AI Copilot sections" />
      <AsyncView load="copilot">{(d) => <Body data={d} />}</AsyncView>
    </div>
  );
}

function Body({ data }) {
  const toast = useToast();
  const { event } = useSession();
  const [busy, setBusy] = useState(false);
  const [reqErr, setReqErr] = useState('');
  const [pending, setPending] = useState(data.budget.requested);
  const [enabled, setEnabled] = useState(data.enabled);
  const [offOpen, setOffOpen] = useState(false);
  const [reqOpen, setReqOpen] = useState(false);
  const [cap, setCap] = useState('');
  const [capErr, setCapErr] = useState('');
  const { budget } = data;
  const pct = budget.cap > 0 ? Math.min(100, Math.round((budget.used / budget.cap) * 100)) : 0;

  const setOn = async (on) => {
    setBusy(true);
    try { await aiApi.setCopilotEnabled(event.id, on); setEnabled(on); toast.success(on ? 'AI Copilot turned on' : 'AI Copilot turned off'); setOffOpen(false); }
    catch (e) { toast.error(e.status === 403 ? 'You don’t have permission to change this setting' : errorText(e)); setOffOpen(false); }
    finally { setBusy(false); }
  };
  const toggle = (on) => (on ? setOn(true) : setOffOpen(true));
  const submit = async () => {
    const n = Number(cap);
    if (!cap || !Number.isFinite(n) || n <= 0) { setCapErr('Enter a monthly cap greater than 0.'); return; }
    setBusy(true); setReqErr('');
    try {
      await aiApi.requestBudget(event.id, n);
      setPending(n); setReqOpen(false); setCap(''); setCapErr('');
      toast.success('Budget change requested — the platform team will review it');
    } catch (e) {
      const fe = fieldErrors(e);
      if (fe.requestedCapMinor) setCapErr(fe.requestedCapMinor); else setReqErr(e.status === 403 ? 'You don’t have permission to request a budget change.' : errorText(e));
    } finally { setBusy(false); }
  };

  return (
    <>
      <div className={s.kpis}>{data.kpis.map(({ key, ...k }) => <StatCard key={key} {...k} />)}</div>
      <div className="grid-main-side">
        <Card title="Copilot mode" subtitle="DEC-M8-01 · AIC-008, AIC-009">
          <div className={s.setting}>
            <div><h4>Copilot enabled for this event</h4><p>When off, attendees see regular app search instead (Proposed).</p></div>
            <Toggle checked={enabled} onChange={toggle} disabled={busy} label={enabled ? 'On' : 'Off'} />
          </div>
          <div className={s.setting}>
            <div><h4>Answer-only mode (first release)</h4><p>Copilot answers questions with sources. It does not save sessions, send meeting requests, buy tickets or issue refunds.</p></div>
            <Badge tone="neutral"><Icon name="lock" size={12} /> Locked</Badge>
          </div>
          <div className={s.setting}>
            <div><h4>Personal context (my ticket, agenda, meetings)</h4><p>Read-only, identity-checked lookups (§7.2). Eligibility, prices and capacity come from backend APIs, not the model (AIC-004).</p></div>
            <Badge tone="neutral"><Icon name="lock" size={12} /> Locked</Badge>
          </div>
          <div className={s.setting}>
            <div><h4>Languages</h4><p>Arabic and English questions and answers (AIC-001). Answers follow the attendee’s app language.</p></div>
            <Badge tone="info">AR · EN</Badge>
          </div>
        </Card>

        <div className="stack">
          <Card title="AI budget for this event" subtitle="Set by the platform team · changes need their approval">
            <dl className={s.kv}>
              <div><dt>Monthly cap</dt><dd>{budget.cap > 0 ? egp(budget.cap) : 'Not set'}</dd></div>
              <div><dt>Used this month</dt><dd>{egp(budget.used)}</dd></div>
            </dl>
            <div style={{ margin: '14px 0 6px' }}><ProgressBar value={budget.used} max={budget.cap} tone="navy" label="Budget used" /></div>
            <p className={s.muted}>{budget.cap > 0 ? `${pct}% used` : 'No cap set by the platform team yet'} · resets {budget.resets}</p>
            {pending != null && <p className={s.muted} style={{ marginTop: 6 }}>Change requested: <b>{egp(pending)}</b> · waiting for the platform team</p>}
            <Button style={{ marginTop: 14 }} onClick={() => setReqOpen(true)}>Request budget change</Button>
          </Card>
          <Card title="Always enforced" subtitle="Not configurable">
            <ul className={s.locked}>
              {data.enforced.map((t) => <li key={t}><Icon name="check" size={16} />{t}</li>)}
            </ul>
          </Card>
        </div>
      </div>

      <Modal open={reqOpen} onClose={() => { setReqOpen(false); setReqErr(''); }} title="Request a new monthly cap" subtitle="The platform team sets AI budgets. Your request applies after they approve it."
        footer={<><Button onClick={() => setReqOpen(false)}>Cancel</Button><Button variant="primary" loading={busy} onClick={submit}>Send request</Button></>}>
        <div className="stack">
          {reqErr && <Banner tone="error" icon="x-circle">{reqErr}</Banner>}
          <p className={s.muted}>Current cap <b>{budget.cap > 0 ? egp(budget.cap) : 'not set'}</b></p>
          <Field label="New monthly cap (EGP)" required error={capErr}>{(p) => <Input {...p} type="number" min="0" value={cap} invalid={!!capErr} onChange={(e) => setCap(e.target.value)} />}</Field>
          {/* GAP: the budget-request endpoint stores only the requested cap, so the dialog has no free-text reason. */}
        </div>
      </Modal>
      <ConfirmDialog open={offOpen} onClose={() => setOffOpen(false)} tone="danger" confirmLabel="Turn off Copilot" title="Turn off AI Copilot for this event?"
        loading={busy} onConfirm={() => setOn(false)}>
        Attendees see regular app search instead (Proposed). You can turn it back on any time.
      </ConfirmDialog>
    </>
  );
}

'use client';

import { useState } from 'react';
import { Badge, Banner, Button, Card, Checkbox, DataTable, Icon, Select, Toggle, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { aiApi } from './api';
import { errorText } from './errors';
import AsyncView from './components/AsyncView';
import SubNav, { MATCH_TABS } from './components/SubNav';
import s from './ai.module.css';

/** AIM-01 Matchmaking settings & eligibility. */
export default function MatchmakingPage() {
  return (
    <div className={s.page}>
      <PageHeader title="AI Matchmaking" breadcrumb={[{ label: 'Engagement & AI' }, { label: 'AI Matchmaking' }]}
        subtitle="Consent-based people suggestions with explanations. Attendees must opt in to networking and, separately, to AI ranking (AIM-001)." />
      <SubNav items={MATCH_TABS} label="AI Matchmaking sections" />
      <AsyncView load="matchmaking">{(d) => <Body data={d} />}</AsyncView>
    </div>
  );
}

function Body({ data }) {
  const toast = useToast();
  const { event } = useSession();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [on, setOn] = useState(data.enabled);
  const [roles, setRoles] = useState(data.roles);
  const [dirty, setDirty] = useState(false);
  const upd = (id, patch) => { setRoles((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r))); setDirty(true); };

  const save = async () => {
    setBusy(true); setErr('');
    try { await aiApi.saveEligibility(event.id, { enabled: on, roles }); setDirty(false); toast.success('Matchmaking settings saved'); }
    catch (e) { setErr(e.status === 403 ? 'You don’t have permission to change matchmaking settings.' : errorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <>
      {err && <Banner tone="error" icon="x-circle" title="Couldn’t save" action={<Button size="sm" onClick={save}>Retry</Button>}>{err}</Banner>}
      <div className="grid-main-side">
        <Card title="Matchmaking" subtitle="AIM-010 · AIM-018">
          <div className={s.setting}>
            <div><h4>AI match suggestions for this event</h4><p>Attendees can switch AI matching off and still use manual people search (AIM-018).</p></div>
            <Toggle checked={on} onChange={(v) => { setOn(v); setDirty(true); }} label={on ? 'On' : 'Off'} />
          </div>
          <div className={s.setting}>
            <div><h4>Sparse-profile fallback</h4><p>Shows interest/sector browsing when profiles are thin (AIM-009). Always on in SRS.</p></div>
            <Badge tone="neutral"><Icon name="lock" size={12} /> Always on</Badge>
          </div>
        </Card>
        <Card title="Always enforced" subtitle="AIM-010 · Not configurable (§7.3)">
          <ul className={s.locked}>{data.enforced.map((t) => <li key={t}><Icon name="check" size={16} />{t}</li>)}</ul>
        </Card>
      </div>

      <Card title="Who can be matched and meet" subtitle="Eligible passes and roles (NW-007, AIM-004) · values Proposed" padded={false}
        action={<Button variant="primary" size="sm" disabled={!dirty} loading={busy} onClick={save}>Save changes</Button>}>
        <DataTable className={s.flat} rowKey="id" caption="Eligibility by pass and role" rows={roles} columns={[
          { key: 'role', header: 'Pass / role', primary: true },
          { key: 'discoverable', header: 'Discoverable', render: (r) => <Checkbox checked={r.discoverable} aria-label={`${r.role} discoverable`} onChange={(e) => upd(r.id, { discoverable: e.target.checked, suggested: e.target.checked && r.suggested })} /> },
          { key: 'request', header: 'Can request meetings', render: (r) => <Select aria-label={`${r.role} meeting requests`} value={r.request} onChange={(e) => upd(r.id, { request: e.target.value })} options={['Yes', 'No']} style={{ width: 100 }} /> },
          { key: 'suggested', header: 'Can be suggested', render: (r) => <Checkbox checked={r.suggested} disabled={!r.discoverable} aria-label={`${r.role} can be suggested`} onChange={(e) => upd(r.id, { suggested: e.target.checked })} /> },
        ]} />
      </Card>
    </>
  );
}

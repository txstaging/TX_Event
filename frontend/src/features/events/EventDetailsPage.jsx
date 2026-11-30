'use client';

import { useState } from 'react';
import { Link, useParams } from '@/lib/router';
import { Badge, Button, Card, EmptyState, EventStatusBadge, Icon, Skeleton, Tabs, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { errorText } from '@/lib/formErrors';
import { eventsApi } from './api';
import { nextStatus } from './constants';
import { LifecycleStepper } from './components/Steppers';
import { StatusDialog } from './components/Dialogs';
import s from './EventDetailsPage.module.css';

const TABS = ['Overview', 'Venues & zones', 'Tracks', 'FAQ & info', 'Localization & brand', 'Legal', 'Versions'].map((t) => ({ value: t, label: t }));
const TAB_LINKS = { 'Venues & zones': '/agenda/setup', Tracks: '/agenda/setup', 'Localization & brand': 'edit', Legal: 'edit' };

const MOCK_CHECKS = [
  { label: 'Dates & time zone valid', note: 'Required', ok: true },
  { label: 'Pass types & rights complete (6)', note: 'Required', ok: true },
  { label: 'At least one venue published', note: 'Proposed', ok: true },
  { label: 'Legal notices EN / AR', note: 'Proposed', ok: true },
  { label: '3 FAQ items missing Arabic', note: 'Warning only', ok: false },
];

function Meta({ icon, children }) { return <span className={s.meta}><Icon name={icon} size={15} />{children}</span>; }
function Row({ label, value }) { return <div><dt>{label}</dt><dd>{value}</dd></div>; }
const langs = (l) => (l === 'EN · AR' ? 'EN / AR' : l);

/** EV-02 Event details (+ status change dialogs EV-05a / EV-05b). */
export default function EventDetailsPage() {
  const { eventId } = useParams();
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => eventsApi.get(eventId), [eventId]);
  const [tab, setTab] = useState('Overview');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusError, setStatusError] = useState('');

  if (error) return <EmptyState tone="error" icon="shield" title="Could not load the event" text={errorText(error, error.status === 404 ? 'This event does not exist or you cannot see it.' : undefined)} action={<><Button to="/events">Back to events</Button> {error.status !== 404 && error.status !== 403 && <Button onClick={reload}>Try again</Button>}</>} />;
  if (loading || !data) return <div className="stack"><Skeleton height={60} width="50%" /><Skeleton height={180} /><Skeleton height={300} /></div>;

  const e = data;
  const to = nextStatus(e.status);
  const CHECKS = e.readiness ? e.readiness.checks.map((c) => ({ label: c.message, note: c.severity === 'blocking' ? 'Required' : 'Warning only', ok: c.ok })) : MOCK_CHECKS;
  const blocking = CHECKS.filter((c) => !c.ok && c.note !== 'Warning only').map((c) => c.label);
  const perms = e.permissions || [];
  const canStatus = perms.includes('events.status');
  const canEdit = perms.includes('events.write');
  const openConfirm = () => { setStatusError(''); setConfirm(true); };
  const apply = async () => {
    setBusy(true); setStatusError('');
    try {
      await eventsApi.setStatus(e.id, to);
      setConfirm(false);
      toast.success(to === 'Published' ? `“${e.name}” published` : `Status changed to ${to}`);
      reload();
    } catch (err) {
      const list = Array.isArray(err.details) ? err.details.map((d) => d.message).filter(Boolean) : [];
      setStatusError(err.code === 'PUBLISH_BLOCKED' && list.length ? `${err.message}: ${list.join(' · ')}` : errorText(err));
      if (err.code === 'PUBLISH_BLOCKED' || err.status === 409) reload();
    } finally { setBusy(false); }
  };

  return (
    <div className="stack">
      <PageHeader breadcrumb={[{ label: 'Events', to: '/events' }, { label: e.name }]} title={e.name}
        actions={canEdit ? <Button variant="primary" icon="edit" to={`/events/${e.id}/edit`}>Edit event</Button> : null}>
        <div className={s.metaRow}>
          <EventStatusBadge status={e.status} />
          <Meta icon="cal">{e.dates}</Meta>
          <Meta icon="pin">{e.venueName} · {e.city}</Meta>
          <Meta icon="globe">{e.timezone} · {langs(e.languages)}</Meta>
          <span className={s.pub}>· {e.published}</span>
        </div>
      </PageHeader>

      <Tabs items={TABS} value={tab} onChange={setTab} />

      {tab === 'Versions' ? (
        <Card title="Version history" subtitle="Every change is recorded as a version (PL-005 · EV-006)">
          <ul className={s.versions}>
            {e.versions.map((vr) => (
              <li key={vr.v}>
                <Badge tone="neutral">{vr.v}</Badge><span className={s.vBy}>{vr.by}{vr.detail ? ` · ${vr.detail}` : ''}</span>
                {vr.status ? <EventStatusBadge status={vr.status} /> : <Badge tone="neutral">{vr.note}</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      ) : tab !== 'Overview' ? (
        <EmptyState icon="cal" title={tab} text="This section is managed from its own screen."
          action={TAB_LINKS[tab] ? <Button to={TAB_LINKS[tab] === 'edit' ? `/events/${e.id}/edit` : TAB_LINKS[tab]}>Open</Button> : null} />
      ) : (
        <div className={s.layout}>
          <div className={s.col}>
            <Card title="Event status" subtitle="Draft → Published → Open → Closed → Archived (PL-006)"
              action={to && canStatus ? <button type="button" className={s.link} onClick={openConfirm}>{to === 'Published' ? 'Publish event →' : 'Change status →'}</button> : null}>
              <LifecycleStepper status={e.status} />
            </Card>
            <Card title="Event information" subtitle="Bilingual content with fallback (EV-004)" action={canEdit ? <Link to={`/events/${e.id}/edit`}>Edit →</Link> : null}>
              <dl className={s.info}>
                <Row label="Name (English)" value={e.name} />
                <Row label="Name (Arabic)" value={e.nameAr ? <span dir="rtl">{e.nameAr}</span> : '—'} />
                <Row label="Event type" value={e.typeLabel || e.type} />
                <Row label="Organization" value={e.org} />
                <Row label="Dates" value={`${e.dates} · ${e.hours.replace(/ /g, '')}`} />
                <Row label="Time zone" value={e.timezoneLabel} />
                <Row label="Default language" value={`${e.defaultLanguage === 'ar' ? 'Arabic' : 'English'} · ${e.fallback === 'none' ? 'no fallback' : `fallback ${e.defaultLanguage === 'ar' ? 'English' : 'Arabic'}`}`} />
                <Row label="Currency" value={e.currencyLabel || e.currency} />
              </dl>
            </Card>
            <Card title="Venues, floors & zones" subtitle="EV-001" action={<Link to="/agenda/setup">Manage →</Link>}>
              {e.venues.length === 0 && <EmptyState icon="pin" title="No venues yet" text="Add the main venue in Agenda setup." />}
              <ul className={s.venues}>
                {e.venues.map((vn) => (
                  <li key={vn.name}>
                    <span className={s.vIcon}><Icon name="pin" size={17} /></span>
                    <span className={s.vText}><b>{vn.name}</b><small>{vn.meta}</small></span>
                    <EventStatusBadge status={vn.status} />
                  </li>
                ))}
              </ul>
            </Card>
          </div>
          <div className={s.col}>
            <Card title="Publish readiness" subtitle="Blocking checks (§4.1)">
              <ul className={s.checks}>
                {CHECKS.map((c) => (
                  <li key={c.label}>
                    <span className={c.ok ? s.ok : s.warn}><Icon name={c.ok ? 'check' : 'alert'} size={14} /></span>
                    <span><b>{c.label}</b><small>{c.note}</small></span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card title="Version history" subtitle="PL-005 · EV-006" action={<button type="button" className={s.link} onClick={() => setTab('Versions')}>View all →</button>}>
              <ul className={s.versions}>
                {e.versions.slice(0, 5).map((vr) => (
                  <li key={vr.v}>
                    <Badge tone="neutral">{vr.v}</Badge><span className={s.vBy}>{vr.by}</span>
                    {vr.status ? <EventStatusBadge status={vr.status} /> : <Badge tone="neutral">{vr.note}</Badge>}
                  </li>
                ))}
              </ul>
            </Card>
            {e.team && (
              <Card title="Team on this event" subtitle="Event-scoped roles" action={<Link to="/team">Manage →</Link>}>
                <ul className={s.team}>
                  {e.team.slice(0, 6).map((m) => (<li key={m.name}><span className={s.av}>{m.initials}</span><b>{m.name}</b><small>{m.role}</small></li>))}
                </ul>
                {e.team.length > 6 && <small>+{e.team.length - 6} more</small>}
              </Card>
            )}
          </div>
        </div>
      )}
      <StatusDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={apply} from={e.status} to={to} loading={busy} blocking={blocking} error={statusError} />
    </div>
  );
}

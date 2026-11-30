'use client';

import { Link } from '@/lib/router';
import { Avatar, Badge, Banner, Button, Card, DataTable, EmptyState, EventStatusBadge, Icon, ProgressBar, Skeleton, StatCard } from '@/components/ui';
import { BarChart, Donut, Legend, LineChart } from '@/components/charts';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { useAsync } from '@/lib/hooks';
import { formatNumber } from '@/lib/format';
import { dashboardApi } from './api';
import s from './DashboardPage.module.css';

const SESSION_TONE = { Live: 'success', Next: 'info', Waitlist: 'warning', Scheduled: 'neutral' };

/** DB-01 Dashboard overview. */
export default function DashboardPage() {
  const { event } = useSession();
  const { data, loading, error, reload } = useAsync(() => dashboardApi.get(event.id), [event.id]);

  if (error?.status === 403) return <EmptyState icon="shield" title="You don’t have access to the dashboard" text="The dashboard is limited to organizer roles. Gate staff can use Check-in." action={<Button to="/check-in">Go to Check-in</Button>} />;
  if (error) return <EmptyState tone="error" icon="shield" title="Could not load the dashboard" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  if (loading || !data) return <DashboardSkeleton />;

  const { event: ev } = data;
  return (
    <>
      <PageHeader title={`${greeting()}, ${data.greeting.name}`} subtitle={data.greeting.eventLine}
        actions={<><Button icon="cal1">Last 7 days</Button><Button variant="primary" icon="dl" to="/reports">Export report</Button></>} />

      <section className={s.hero}>
        <div className={s.heroMain}>
          <div className={s.heroTitle}><h2>{ev.name}</h2><EventStatusBadge status={ev.status} /></div>
          <p>{ev.dates}</p>
        </div>
        <dl className={s.facts}>
          {[['Event day', ev.day], ['Ticket sales', ev.sales], ...(ev.copilot ? [['AI Copilot', ev.copilot], ['AI Matchmaking', ev.matchmaking]] : [['Capacity', ev.capacity], ['Time zone', ev.timezone]])].map(([k, v]) => (
            <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>
        <Button to={`/events/${ev.id || event.id}`} className={s.manage}>Manage event</Button>
      </section>

      <div className="grid-kpi">
        {data.kpis.map((k) => <StatCard key={k.key} {...(({ key, ...rest }) => rest)(k)} />)}
      </div>

      <div className="grid-main-side">
        <Card title="Registrations & ticket sales" subtitle="Daily · last 30 days" action={<Link to="/reports/registrations">View report →</Link>}>
          <Legend items={[{ name: 'Registrations', color: '#0a3f8b' }, { name: 'Tickets sold', color: '#00b3c9' }]} />
          <LineChart labels={data.sales.labels} series={[
            { name: 'Tickets sold', color: '#00b3c9', data: data.sales.tickets, dashed: true },
            { name: 'Registrations', color: '#0a3f8b', data: data.sales.registrations, area: true },
          ]} formatTooltip={(sr, v) => `${v} ${sr.name.toLowerCase()}`} />
        </Card>

        <Card title="Scans by decision code" subtitle="All scans · all time" action={<Link to="/check-in">Open →</Link>}>
          {data.scans.segments.length ? (
            <div className={s.scans}>
              <Donut segments={data.scans.segments} size={128} thickness={18} centerLabel="valid" />
              <ul className={s.codes}>
                {data.scans.segments.map((sg) => <li key={sg.name}><i style={{ background: sg.color }} /><span>{sg.name}</span><b>{formatNumber(sg.value)}</b></li>)}
              </ul>
            </div>
          ) : <EmptyState icon="scan1" title="No scans yet" text="Scan decisions appear here once check-in starts." />}
          {data.scans.note && <Banner tone="warning" icon="wifi" className={s.note}>{data.scans.note}</Banner>}
        </Card>
      </div>

      <div className="grid-main-side">
        <Card title="Upcoming sessions" subtitle="Next 3 hours" action={<Link to="/agenda">View agenda →</Link>} padded={data.sessions.length === 0}>
          {data.sessions.length === 0 ? <EmptyState icon="clock1" title="No sessions in the next 3 hours" text="Published sessions starting soon are listed here." /> : <DataTable className={s.flat} columns={[
            { key: 'time', header: 'Time', width: 70, primary: true },
            { key: 'title', header: 'Session', primary: true },
            { key: 'room', header: 'Room', hideBelow: 'sm' },
            { key: 'cap', header: 'Capacity', render: (r) => !r.cap ? '—' : <div className={s.cap}><span>{r.used >= r.cap ? 'Full' : `${formatNumber(r.used)} / ${formatNumber(r.cap)}`}</span><ProgressBar value={r.used} max={r.cap} tone={r.used >= r.cap ? 'warning' : r.used / r.cap < 0.7 && r.cap > 100 ? 'navy' : 'navy'} label="Capacity" /></div> },
            { key: 'status', header: 'Status', render: (r) => <Badge tone={SESSION_TONE[r.status]} dot={r.status === 'Live'}>{r.status}</Badge> },
          ]} rows={data.sessions} rowKey={(r) => r.id || r.title} />}
        </Card>

        <Card title="Quick actions" subtitle="Proposed widget">
          <ul className={s.actions}>
            {data.quickActions.map((a) => (
              <li key={a.label}><Link to={a.to} className={s.action}><span className={`${s.tile} ${s[a.tint]}`}><Icon name={a.icon} size={16} /></span><span className="grow">{a.label}</span><span className={s.plus}>+</span></Link></li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="grid-2">
        <Card title="Meeting activity" subtitle={`Conversion ${data.meetings.conversion ?? 63}% · last 7 days`} action={<Link to="/ai/matchmaking/analytics">View report →</Link>}>
          <div className={s.totals}>{data.meetings.totals.map((t) => <div key={t.label}><small>{t.label}</small><b>{t.value}</b></div>)}</div>
          <BarChart data={data.meetings.bars} highlight={data.meetings.bars.length - 1} height={160} />
        </Card>
        <Card title="Recent activity" subtitle="From audit log" action={<Link to="/audit">View audit log →</Link>}>
          {data.activity.length === 0 ? <EmptyState icon="clock1" title="No activity yet" text="Changes made by your team appear here." /> : <ul className={s.feed}>
            {data.activity.map((a, i) => (
              <li key={a.id || i}><Avatar name={a.initials} size={32} /><p className="grow"><b>{a.who}</b> {a.text}</p><time>{a.ago}</time></li>
            ))}
          </ul>}
        </Card>
      </div>
    </>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function DashboardSkeleton() {
  return (
    <>
      <Skeleton height={36} width="40%" />
      <Skeleton height={78} radius={16} />
      <div className="grid-auto">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} height={130} radius={16} />)}</div>
      <Skeleton height={320} radius={16} />
    </>
  );
}

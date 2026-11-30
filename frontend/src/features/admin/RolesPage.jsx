'use client';

import { Button, Card, EmptyState, Icon, Skeleton } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { errorText } from '@/lib/formErrors';
import { adminApi } from './api';
import AdminTabs from './components/AdminTabs';
import s from './RolesPage.module.css';

/** US-03 Roles & permissions matrix — read-only; scrolls inside its card with a sticky first column. */
export default function RolesPage() {
  const { data, loading, error, reload } = useAsync(() => adminApi.roles(), []);

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Roles & Audit' }, { label: 'Roles & permissions' }]} title="Roles & Audit"
        subtitle="Read-only view of what each role can do. Defaults confirmed 23 Nov (DEC-RL-02)." />
      <AdminTabs />

      {error && (error.status === 403
        ? <EmptyState icon="shield" title="No access to roles" text="Your role on this event does not include team management." />
        : <EmptyState tone="error" icon="x-circle" title="Couldn’t load the roles" text={errorText(error)} action={<Button onClick={reload}>Try again</Button>} />)}
      {loading && !error && <Skeleton height={420} />}
      {data && (
        <>
          <Card title="Permissions by role" subtitle="What each role can do on its organization’s events" padded={false}>
            <div className={s.scroll} tabIndex={0} role="region" aria-label="Permissions by role">
              <table className={s.table}>
                <thead>
                  <tr>
                    <th scope="col">Module / permission</th>
                    {data.columns.map((c) => <th scope="col" key={c}>{c}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map(([module, ...cells]) => (
                    <tr key={module}>
                      <th scope="row">{module}</th>
                      {cells.map((v, i) => <td key={i} title={v.length > 24 ? v : undefined} className={v === '—' ? s.none : undefined}><span>{v}</span></td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Supervisor permission — what it allows" subtitle="DEC-RL-01 · granted by the Organizer owner · every action is in the audit log">
            <div className={s.cards}>
              {data.supervisor.map((c) => (
                <div key={c.title} className={s.tile}>
                  <span className={s.ico}><Icon name={c.icon} size={18} /></span>
                  <p className={s.tTitle}>{c.title}</p>
                  <p className={s.tText}>{c.text}</p>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </>
  );
}

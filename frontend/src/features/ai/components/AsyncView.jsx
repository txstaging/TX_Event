'use client';

import { Button, Card, EmptyState, Skeleton } from '@/components/ui';
import { useSession } from '@/app/session';
import { useAsync } from '@/lib/hooks';
import { aiApi } from '../api';
import { isForbidden } from '../errors';

/** Loads aiApi[key] for the current event and renders skeleton / error states; children get the data. */
export default function AsyncView({ load, children, params }) {
  const { event } = useSession();
  const { data, loading, error, reload } = useAsync(() => aiApi[load](event.id, params), [event.id, load, JSON.stringify(params)]);
  if (isForbidden(error)) return <EmptyState icon="shield" title="No access" text="Your role can’t view this AI screen. Ask an organizer to change your permissions." />;
  if (error) return <EmptyState tone="error" icon="shield" title="Could not load this screen" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  if (loading || !data) {
    return <Card><Skeleton height={16} width="40%" /><div style={{ height: 14 }} /><Skeleton height={14} width="90%" /><div style={{ height: 10 }} /><Skeleton height={14} width="75%" /></Card>;
  }
  return children(data);
}

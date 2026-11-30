'use client';

import { useState } from 'react';
import { useParams } from '@/lib/router';
import { Badge, Banner, Button, Card, ConfirmDialog, DataTable, EmptyState, Skeleton, StatCard, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useSession } from '@/app/session';
import { useAsync } from '@/lib/hooks';
import { notificationsApi } from './api';
import { STATUS_TONE } from './mock';
import s from './notifications.module.css';

/** NT-03 Delivery status. */
export default function DeliveryPage() {
  const { notificationId } = useParams();
  const { event } = useSession();
  const { data, loading, error, reload } = useAsync(() => notificationsApi.get(event.id, notificationId), [event.id, notificationId]);
  const toast = useToast();
  const [action, setAction] = useState(null); // 'send' | 'cancel'
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const crumbs = [{ label: 'Notifications', to: '/notifications' }, { label: data?.title ?? 'Message' }];

  const run = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await (action === 'send' ? notificationsApi.send(event.id, notificationId) : notificationsApi.cancel(event.id, notificationId));
      toast.success(action === 'send' ? 'Message sent' : 'Message cancelled');
      setAction(null);
      reload();
    } catch (err) {
      setFailure(err.status === 403 ? 'You do not have permission to send messages.' : err.message);
      if (err.status === 409) reload();
    } finally { setBusy(false); }
  };

  if (error?.status === 403) return <EmptyState icon="shield" title="No access to this message" text="Your role cannot view notifications for this event." />;
  if (error?.status === 404) return <EmptyState icon="bell" title="Message not found" text="It may have been removed." action={<Button to="/notifications">Back to messages</Button>} />;
  if (error) return <EmptyState tone="error" icon="shield" title="Could not load delivery status" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  if (loading || !data) return <><PageHeader breadcrumb={crumbs} title="Delivery status" /><Skeleton height={146} radius={16} /><Skeleton height={226} radius={16} /></>;

  return (
    <>
      <PageHeader breadcrumb={crumbs} title={data.title} subtitle={data.meta}
        actions={<>
          {['draft', 'scheduled'].includes(data.rawStatus) && <Button onClick={() => { setFailure(null); setAction('cancel'); }}>Cancel message</Button>}
          {['draft', 'scheduled'].includes(data.rawStatus) && <Button variant="primary" onClick={() => { setFailure(null); setAction('send'); }}>Send now</Button>}
          <Badge tone={STATUS_TONE[data.status] || 'neutral'}>{data.status}</Badge>
        </>} />
      <div className={s.kpis}>
        <StatCard label="Delivered" value={data.delivered} icon="check" tint="lime"><div className={s.kpiExtra}><Badge tone="success">Delivered</Badge><span>push + email</span></div></StatCard>
        <StatCard label="Queued / retrying" value={data.queued} icon="clock" tint="navy"><div className={s.kpiExtra}><span>auto-retry · OP-003</span></div></StatCard>
        <StatCard label="Failed" value={data.failed} icon="x" tint="warning"><div className={s.kpiExtra}><Badge tone="error">Failed</Badge><span>invalid token / bounce</span></div></StatCard>
        <StatCard label="Suppressed" value={data.suppressed} icon="shield" tint="purple"><div className={s.kpiExtra}><span>consent / duplicate</span></div></StatCard>
      </div>
      <Card title="By channel" subtitle="Delivery state" padded={false}>
        <DataTable className={s.flat} rows={data.channels} empty={<EmptyState icon="bell" title="Nothing delivered yet" text="Delivery numbers appear once the message is sent." />} rowKey="channel" caption="Delivery by channel" columns={[
          { key: 'channel', header: 'Channel', width: 240, primary: true },
          { key: 'sent', header: 'Sent', width: 210 },
          { key: 'delivered', header: 'Delivered', width: 220 },
          { key: 'failed', header: 'Failed', width: 220 },
          { key: 'suppressed', header: 'Suppressed' },
        ]} />
      </Card>
      <ConfirmDialog open={!!action} onClose={() => setAction(null)} onConfirm={run} loading={busy}
        title={action === 'send' ? 'Send message now' : 'Cancel message'} confirmLabel={action === 'send' ? 'Send now' : 'Cancel message'}>
        {failure && <Banner tone="error" title={action === 'send' ? 'Not sent' : 'Not cancelled'}>{failure}</Banner>}
        <p>{action === 'send' ? 'The message is sent to everyone in the audience who consented. This cannot be undone.' : 'The message will not be sent. This cannot be undone.'}</p>
      </ConfirmDialog>
    </>
  );
}

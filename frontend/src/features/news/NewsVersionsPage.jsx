'use client';

import { useState } from 'react';
import { useNavigate, useParams } from '@/lib/router';
import { Badge, Banner, Button, Card, DataTable, EmptyState, Field, Icon, Modal, Select, Skeleton, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync, useDisclosure } from '@/lib/hooks';
import { newsApi } from './api';
import { NEWS_STATUS_TONE } from './mock';
import { errorText, fieldErrors, isForbidden } from './errors';
import s from './NewsVersionsPage.module.css';

/** NH-05 Item details & version history (+ NH-05a Retract dialog). */
export default function NewsVersionsPage() {
  const { newsId } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const retract = useDisclosure();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState();
  const [apiErr, setApiErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState(true);
  const { data, loading, error, reload } = useAsync(() => newsApi.getPublished(newsId), [newsId]);

  if (isForbidden(error)) return <EmptyState icon="shield" title="No access to News & Editorial" text="Your role can’t view this item." action={<Button to="/news">Back to the queue</Button>} />;
  if (error) return <EmptyState tone="error" icon="x-circle" title="Could not load this item" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  if (loading || !data) return <><PageHeader title="Item details" /><Skeleton height={300} /></>;

  const confirmRetract = async () => {
    if (!reason) { setReasonError('Choose a reason'); return; }
    setBusy(true); setApiErr('');
    try {
      await newsApi.retract(newsId, reason);
      retract.onClose(); setReason('');
      toast.success?.('Item retracted — history stays here');
      reload();
    } catch (e) {
      const fe = fieldErrors(e);
      if (fe.reason) setReasonError(fe.reason); else setApiErr(isForbidden(e) ? 'You don’t have permission to retract news items.' : errorText(e));
    } finally { setBusy(false); }
  };
  const closeDialog = () => { retract.onClose(); setReason(''); setReasonError(undefined); setApiErr(''); };
  const status = data.status;
  const canAct = data.statusKey === 'published' || data.statusKey === 'corrected';

  const columns = [
    { key: 'v', header: 'Version', width: 90, render: (r) => <b className={s.ver}>{r.v}</b> },
    { key: 'status', header: 'Status', width: 140, render: (r) => <Badge tone={NEWS_STATUS_TONE[r.status]} dot>{r.status}</Badge> },
    { key: 'editedBy', header: 'Edited by', width: 130 },
    { key: 'publishedBy', header: 'Published by', width: 130, hideBelow: 'sm' },
    { key: 'at', header: 'Timestamp', width: 150 },
    { key: 'ai', header: 'AI', width: 92, hideBelow: 'md' },
  ];

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'News & Editorial', to: '/news' }, { label: data.title }]} title={data.title} subtitle={data.subtitle}
        actions={<>
          <Badge tone={NEWS_STATUS_TONE[status]} dot>{status}</Badge>
          {canAct && <Button variant="danger" onClick={retract.onOpen}>Retract…</Button>}
          {canAct ? <Button onClick={() => navigate(`/news/${newsId}`)}>Correct</Button> : data.statusKey !== 'retracted' && <Button onClick={() => navigate(`/news/${newsId}`)}>Edit</Button>}
        </>} />

      <div className={s.layout}>
        <div className={s.col}>
          <Card title="Version history" subtitle="Source, original date, editor and status kept per version (§7.4, EV-006)" padded={false} className={s.tableCard}>
            <DataTable className={s.flat} columns={columns} rows={data.versions} rowKey="v" caption="Version history" />
          </Card>
          <Card title={`Current content (v${data.version})`} subtitle="EN · AR">
            <div className={s.content}>
              <div><span>English</span><p>{data.contentEn}</p></div>
              <div dir="rtl"><span>العربية</span><p>{data.contentAr}</p></div>
            </div>
          </Card>
        </div>

        <div className={s.col}>
          <Card title="Publication record" subtitle="EV-006">
            <dl className={s.record}>
              {data.record.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>
          </Card>
          {hint && (
            <Banner tone="info" icon="info" className={s.hint} title="Correct or retract?"
              action={<button type="button" className={s.dismiss} aria-label="Dismiss" onClick={() => setHint(false)}><Icon name="x" size={16} /></button>}>
              Correct publishes a new version with a “corrected” label. Retract removes it from the app; the history stays here.
            </Banner>
          )}
        </div>
      </div>

      <Modal open={retract.open} onClose={closeDialog} title={`Retract “${data.title}”?`}
        subtitle="It is removed from active feeds and caches promptly (NH-010). History stays in admin."
        footer={<><Button onClick={closeDialog}>Cancel</Button><Button variant="danger" loading={busy} onClick={confirmRetract}>Retract item</Button></>}>
        {apiErr && <Banner tone="error" icon="x-circle">{apiErr}</Banner>}
        <Field label="Reason" required hint="Shown in version history" error={reasonError}>
          {(p) => <Select {...p} invalid={!!reasonError} value={reason} onChange={(e) => { setReason(e.target.value); setReasonError(undefined); }} placeholder="Choose a reason" options={newsApi.meta.retractReasons} />}
        </Field>
      </Modal>
    </>
  );
}

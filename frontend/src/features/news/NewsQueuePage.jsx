'use client';

import { useState } from 'react';
import { useNavigate, useSearchParams } from '@/lib/router';
import { Badge, Button, Card, DataTable, EmptyState, Icon, PageNumbers, SearchInput, Select, Tabs } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { STATUS_KEYS, newsApi } from './api';
import { isForbidden } from './errors';
import { NEWS_STATUS_TONE } from './mock';
import s from './NewsQueuePage.module.css';

const PAGE_SIZE = 10;
const STATUS_NAME = { draft: 'Draft', review: 'In review', approved: 'Approved', scheduled: 'Scheduled', published: 'Published', corrected: 'Corrected', retracted: 'Retracted' };
const BREADCRUMB = [{ label: 'Engagement & AI' }, { label: 'News & Editorial' }];

function TypeCell({ row }) {
  if (row.urgent) return <Badge tone="error" dot>{row.type} · urgent</Badge>;
  if (row.type === 'Sponsored') return <Badge tone="neutral" dot>{row.type}</Badge>;
  return row.type;
}

/** NH-01 Editorial queue (+ error state). `?error=1` previews the error frame. */
export default function NewsQueuePage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [feed, setFeed] = useState('all');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [lang, setLang] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const forceError = params.get('error') === '1';
  const meta = newsApi.meta;

  const { data, loading, error, reload } = useAsync(
    () => (forceError ? Promise.reject(new Error('Something went wrong on our side. Your drafts are safe. Try again.')) : newsApi.list({ feed, status, q, type, category, lang, page, pageSize: PAGE_SIZE })),
    [feed, status, q, type, category, lang, page, forceError],
  );
  const reset = (fn) => (v) => { fn(v); setPage(1); };
  const noAccess = isForbidden(error);
  const open = (r) => navigate(r.status === 'Published' || r.status === 'Corrected' || r.status === 'Retracted' ? `/news/${r.id}/versions` : `/news/${r.id}`);

  const columns = [
    { key: 'title', header: 'Title', primary: true, width: 300 },
    { key: 'type', header: 'Type', width: 170, render: (r) => <TypeCell row={r} /> },
    { key: 'lang', header: 'Lang.', width: 90, hideBelow: 'md' },
    { key: 'author', header: 'Author', width: 100, hideBelow: 'md' },
    { key: 'ai', header: 'AI', width: 110, hideBelow: 'md', render: (r) => (r.ai ? <Badge tone="neutral" dot>AI assisted</Badge> : '—') },
    { key: 'source', header: 'Source', width: 110, hideBelow: 'md', render: (r) => (r.source.endsWith('record') && r.source.startsWith('Speaker') ? <b className={s.link}>{r.source}</b> : <span className={s.ellip}>{r.source}</span>) },
    { key: 'status', header: 'Status', width: 130, render: (r) => <Badge tone={NEWS_STATUS_TONE[r.status]} dot>{r.status}</Badge> },
    { key: 'version', header: 'Ver.', width: 60, hideBelow: 'sm', render: (r) => `v${r.version}` },
    { key: 'more', header: '', width: 40, hideBelow: 'sm', render: (r) => <button type="button" className={s.more} aria-label={`Open ${r.title}`} onClick={(e) => { e.stopPropagation(); open(r); }}><Icon name="more" size={18} /></button> },
  ];

  return (
    <>
      <PageHeader breadcrumb={BREADCRUMB} title="News & Editorial"
        subtitle={error
          ? 'Two feeds: Operational updates and Event news — only about events on this platform (DEC-NH-01).'
          : 'Two feeds: Operational updates and Event news — only about events on this platform (DEC-NH-01). Nothing is published without approval (NH-005, NH-009).'}
        actions={<Button variant="primary" icon="plus" to="/news/new">Create item</Button>} />

      {noAccess ? (
        <Card className={s.errCard}><div className={s.errWrap}><EmptyState icon="shield" title="No access to News & Editorial" text="Your role can’t view the editorial queue. Ask an organizer to change your permissions." /></div></Card>
      ) : error ? (
        <Card className={s.errCard}>
          <div className={s.errWrap}>
            <EmptyState tone="error" icon="x-circle" title="Couldn’t load the editorial queue" text="Something went wrong on our side. Your drafts are safe. Try again."
              action={<Button onClick={reload}>Try again</Button>} />
          </div>
        </Card>
      ) : (
        <>
          <Tabs value={feed} onChange={reset(setFeed)} items={[
            { value: 'all', label: 'All feeds' },
            { value: 'ops', label: 'Operational updates', count: data?.feedCounts?.ops },
            { value: 'event', label: 'Event news', count: data?.feedCounts?.event },
          ]} />
          <div className={s.chips} role="group" aria-label="Filter by status">
            {STATUS_KEYS.map((k) => (
              <button key={k} type="button" className={`${s.chip} ${status === k ? s.chipOn : ''}`} aria-pressed={status === k}
                onClick={() => { setStatus(status === k ? '' : k); setPage(1); }}>
                {STATUS_NAME[k]}<span>{data?.counts?.[k] ?? 0}</span>
              </button>
            ))}
          </div>

          <Card padded={false}>
            <div className={s.toolbar}>
              <SearchInput className={s.search} value={q} onChange={reset(setQ)} placeholder="Search title, author or source…" aria-label="Search news" />
              <Select aria-label="Type" className={s.filter} value={type} onChange={(e) => reset(setType)(e.target.value)}
                options={[{ value: '', label: 'Type: All' }, ...meta.types.map((t) => ({ value: t, label: `Type: ${t}` }))]} />
              <Select aria-label="Category" className={s.filter} value={category} onChange={(e) => reset(setCategory)(e.target.value)} options={[{ value: '', label: 'Category: All' }, ...meta.categories.map((t) => ({ value: t, label: `Category: ${t}` }))]} />
              <Select aria-label="Language" className={s.filter} value={lang} onChange={(e) => reset(setLang)(e.target.value)}
                options={[{ value: '', label: 'Language: Any' }, { value: 'EN', label: 'Language: EN' }, { value: 'AR', label: 'Language: AR' }]} />
              
            </div>
            <DataTable className={s.flat} columns={columns} rows={data?.rows} loading={loading} rowKey="id" onRowClick={open} caption="Editorial queue"
              empty={<EmptyState icon="news" title={status || q || type || category || lang || feed !== 'all' ? 'No items match' : 'No news items yet'} text={status || q || type || category || lang || feed !== 'all' ? 'Try another status or clear the search.' : 'Create the first item to start the editorial queue.'} />} />
            <PageNumbers page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onChange={setPage} />
          </Card>
        </>
      )}
    </>
  );
}

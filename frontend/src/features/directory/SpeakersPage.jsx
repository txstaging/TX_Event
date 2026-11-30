'use client';

import { useEffect, useState } from 'react';
import { useNavigate } from '@/lib/router';
import { Avatar, Badge, Banner, Button, Card, DataTable, EmptyState, EventStatusBadge, Icon, Modal, Pagination, SearchInput, Select, useToast } from '@/components/ui';
import { PageHeader } from '@/components/layout';
import { useAsync } from '@/lib/hooks';
import { directoryApi, SPEAKER_ROLES } from './api';
import DirectoryTabs from './components/DirectoryTabs';
import RowMenu from './components/RowMenu';
import s from './Directory.module.css';

const PAGE_SIZE = 10;
const GAP_TONE = { 'EN only': 'warning', 'AR only': 'warning', 'No content': 'warning' };

/** Debounced copy of a value (search box -> query). */
function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** SP-01 Speakers & mentors list (+ DLG SP-01a Delete speaker). */
export default function SpeakersPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [gap, setGap] = useState('');
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState(null);
  const search = useDebounced(q.trim());
  const { data, loading, error, reload } = useAsync(
    () => directoryApi.speakers({ page, pageSize: PAGE_SIZE, q: search, role, status, gap }), [page, search, role, status, gap]);
  const facets = useAsync(() => directoryApi.facets(), []);
  const set = (fn) => (v) => { fn(v); setPage(1); };
  const filtered = !!(search || role || status || gap);

  if (error) {
    return error.status === 403
      ? <EmptyState icon="shield" title="No access" text="Your role cannot view speakers." />
      : <EmptyState tone="error" icon="shield" title="Could not load speakers" text={error.message} action={<Button onClick={reload}>Try again</Button>} />;
  }

  const columns = [
    { key: 'name', header: 'Name', width: 250, primary: true, render: (r) => <span className={s.name}><Avatar name={r.name} size={32} />{r.name}</span> },
    { key: 'role', header: 'Role', width: 110 },
    { key: 'titleCompany', header: 'Title · Company', width: 220, hideBelow: 'md' },
    { key: 'sessions', header: 'Sessions', width: 100, render: (r) => r.sessions.length },
    { key: 'content', header: 'Content', width: 130, render: (r) => (GAP_TONE[r.content] ? <Badge tone="warning" dot>{r.content}</Badge> : r.content) },
    { key: 'status', header: 'Status', width: 130, render: (r) => <EventStatusBadge status={r.status} /> },
    { key: 'edited', header: 'Edited', width: 160, hideBelow: 'md' },
    { key: 'actions', header: '', width: 50, align: 'right', render: (r) => (
      <RowMenu label={r.name} items={[{ label: 'Edit', onClick: () => navigate(`/speakers/${r.id}`) }, { label: 'Delete', danger: true, onClick: () => setTarget(r) }]} />
    ) },
  ];
  const noData = !loading && !filtered && data?.total === 0;

  return (
    <div className={s.page}>
      <PageHeader title="Speakers & Exhibitors" breadcrumb={[{ label: 'Event setup' }, { label: 'Speakers & Exhibitors' }]}
        subtitle="Published profiles appear in the attendee app and web (EV-002, EX-001). Bilingual with fallback (EV-004)."
        actions={<><Button to="/import">Import</Button><Button variant="primary" icon="plus" to="/speakers/new">Add speaker</Button></>} />
      <DirectoryTabs speakerCount={facets.data?.speakers} partnerCount={facets.data?.partners} />
      <Card padded={false} className={s.card}>
        <div className={s.toolbar}>
          <SearchInput className={s.search} value={q} onChange={set(setQ)} placeholder="Search speakers by name or company…" aria-label="Search speakers" />
          <Select className={s.filter} aria-label="Role" value={role} onChange={(e) => set(setRole)(e.target.value)} options={[{ value: '', label: 'Role: All' }, ...SPEAKER_ROLES]} />
          <Select className={s.filter} aria-label="Status" value={status} onChange={(e) => set(setStatus)(e.target.value)} options={[{ value: '', label: 'Status: All' }, { value: 'published', label: 'Published' }, { value: 'draft', label: 'Draft' }]} />
          <Select className={s.filter} aria-label="Language gaps" value={gap} onChange={(e) => set(setGap)(e.target.value)}
            options={[{ value: '', label: 'Language gaps: Any' }, { value: 'ar', label: 'Missing Arabic' }, { value: 'en', label: 'Missing English' }]} />
          <span className={s.spacer} />
        </div>
        <DataTable columns={columns} rows={data?.items || []} rowKey="id" loading={loading && !data} onRowClick={(r) => navigate(`/speakers/${r.id}`)}
          empty={noData
            ? <EmptyState icon="users" title="No speakers yet" text="Add your first speaker or import a CSV." action={<Button variant="primary" icon="plus" to="/speakers/new">Add speaker</Button>} />
            : <EmptyState icon="search" title="No speakers match" text="Try a different search or clear the filters." />} />
        <div className={s.foot}><Pagination page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onChange={setPage} /></div>
      </Card>
      <DeleteDialog speaker={target} onClose={() => setTarget(null)} onDone={(msg) => { toast.success(msg); setTarget(null); reload(); facets.reload(); }} />
    </div>
  );
}

/** Blocks deletion while the speaker is attached to sessions (SP-01a, the API answers 409); otherwise a plain confirmation. */
function DeleteDialog({ speaker, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(null); // sessions [{id,title,status}]
  const [fail, setFail] = useState('');
  useEffect(() => { setBlocked(null); setFail(''); }, [speaker?.id]);
  const detail = useAsync(() => (speaker && speaker.sessions.length ? directoryApi.speaker(speaker.id) : Promise.resolve(null)), [speaker?.id]);
  if (!speaker) return null;
  const attached = blocked || detail.data?.sessions || [];
  const isBlocked = speaker.sessions.length > 0 || !!blocked;
  const n = attached.length || speaker.sessions.length;

  const confirm = async () => {
    setBusy(true); setFail('');
    try { await directoryApi.deleteSpeaker(speaker.id); onDone(`${speaker.name} deleted`); } catch (err) {
      if (err.status === 409 && err.code === 'SPEAKER_HAS_SESSIONS') setBlocked((err.details?.sessions || []).map((x) => ({ id: x.id, title: x.title?.en || x.title?.ar || '', status: x.status === 'published' ? 'Published' : 'Draft' })));
      else setFail(err.status === 403 ? 'You do not have permission to delete speakers.' : err.message);
    } finally { setBusy(false); }
  };
  const unpublish = async () => {
    setBusy(true); setFail('');
    try { await directoryApi.unpublishSpeaker(speaker.id); onDone(`${speaker.name} unpublished`); } catch (err) { setFail(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} size="sm" title={isBlocked ? `Can’t delete “${speaker.name}” yet` : `Delete “${speaker.name}”?`}
      footer={isBlocked
        ? <><Button onClick={onClose}>Close</Button><Button variant="primary" loading={busy} disabled={speaker.status !== 'Published'} onClick={unpublish}>Unpublish profile</Button></>
        : <><Button onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} onClick={confirm}>Delete speaker</Button></>}>
      <div className={s.dlgBody}>
        {fail && <Banner tone="error" title="Could not complete">{fail}</Banner>}
        <div className={s.dlgHead}>
          <span className={s.dlgIcon}><Icon name="warn" size={20} /></span>
          <p>{isBlocked
            ? `This speaker is attached to ${n} session${n > 1 ? 's' : ''}. Remove them from those sessions first, or unpublish the profile.`
            : 'This permanently removes the profile from the attendee app and web. This can’t be undone.'}</p>
        </div>
        {isBlocked && <ul className={s.dlgRows}>{attached.map((x) => <li key={x.id || x.title}><span>{x.title}</span><b>{x.status}</b></li>)}</ul>}
      </div>
    </Modal>
  );
}

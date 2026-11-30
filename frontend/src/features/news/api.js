import { ApiError, adminPath, http, httpList, newIdempotencyKey, sessionStore, source } from '@/lib/api';
import { newsMock, newsDetail } from './mock';

// ── mock-mode helpers (demo data) ───────────────────────────────────────────────────────────
const FEED_TYPES = { ops: ['Event alert', 'Agenda update', 'Announcement'], event: ['Event news', 'Sponsored'] };
const blankDraft = { ...newsDetail.draft, id: 'new', headlineEn: '', headlineAr: '', excerptEn: '', excerptAr: '', category: '', linked: '', aiUsed: false, author: 'Sara M.', age: 'just now' };

// ── enum / label maps ───────────────────────────────────────────────────────────────────────
const TYPE_LABEL = { announcement: 'Announcement', alert: 'Event alert', agenda_update: 'Agenda update', speaker_spotlight: 'Speaker spotlight', sponsored: 'Sponsored', industry: 'Industry news' };
const TYPE_VALUE = Object.fromEntries(Object.entries(TYPE_LABEL).map(([k, v]) => [v, k]));
export const NEWS_TYPES = Object.values(TYPE_LABEL);
const OPERATIONAL_TYPES = ['announcement', 'alert', 'agenda_update'];
export const feedForType = (label) => (OPERATIONAL_TYPES.includes(TYPE_VALUE[label]) ? 'operational' : 'event_news');
const FEED_LABEL = { operational: 'Operational updates', event_news: 'Event news' };
export const feedLabel = (feed) => FEED_LABEL[feed] || feed;

const STATUS_LABEL = { draft: 'Draft', review: 'In review', approved: 'Approved', scheduled: 'Scheduled', published: 'Published', corrected: 'Corrected', retracted: 'Retracted' };
export const STATUS_KEYS = Object.keys(STATUS_LABEL);
const LINK_LABEL = { session: 'Session', speaker: 'Speaker', partner: 'Exhibitor', event: 'Event' };
const FEED_KEY = { ops: 'operational', event: 'event_news' };

const tz = () => sessionStore.load()?.event?.timezone || 'Africa/Cairo';
const fmtAt = (iso) => {
  if (!iso) return '—';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz(), day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day} ${p.month} ${p.hour}:${p.minute}`;
};
const ago = (iso) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
};
const initials = (name) => { const [a, ...r] = String(name || '').split(' '); return r.length ? `${a} ${r[r.length - 1][0]}.` : a; };

// ── adapters ────────────────────────────────────────────────────────────────────────────────
function toRow(n) {
  return {
    id: n.id, title: n.title?.en || n.title?.ar || '(untitled)', type: TYPE_LABEL[n.type] || n.type, urgent: n.isUrgent,
    lang: (n.languages || []).join(' · ') || 'EN', author: n.authorLabel || initials(n.author?.name) || '—', ai: !!n.aiAssisted,
    source: n.source?.label || '—', status: STATUS_LABEL[n.status] || n.status, version: n.version,
  };
}

const linkKey = (lr) => (lr?.type ? `${lr.type}:${lr.id || ''}` : '');

function toDraft(n, linkedOptions) {
  return {
    id: n.id, status: STATUS_LABEL[n.status], statusKey: n.status, version: n.version, author: n.authorLabel || n.author?.name || '—', age: ago(n.updatedAt),
    feed: n.feed, type: TYPE_LABEL[n.type] || n.type, category: n.category || '',
    headlineEn: n.title?.en || '', headlineAr: n.title?.ar || '', excerptEn: n.excerpt?.en || '', excerptAr: n.excerpt?.ar || '',
    bodyEn: n.body?.en || '', bodyAr: n.body?.ar || '', event: sessionStore.load()?.event?.name?.en || sessionStore.load()?.event?.name || 'Current event',
    linked: linkKey(n.linkedRecord), linkedOptions, aiUsed: !!n.aiAssisted, isUrgent: !!n.isUrgent,
    retractReason: n.retractReason || null,
  };
}

/** Page form values -> request body (only the fields the editor owns; body is passed through untouched). */
function toBody(f) {
  const [lt, lid] = (f.linked || '').split(':');
  const text = (en, ar) => ({ en: en?.trim() || '', ar: ar?.trim() || '' });
  return {
    type: TYPE_VALUE[f.type] || 'announcement', feed: f.feed || feedForType(f.type), category: f.category || null,
    title: text(f.headlineEn, f.headlineAr), excerpt: text(f.excerptEn, f.excerptAr),
    linkedRecordType: lt || null, linkedRecordId: lt && lt !== 'event' ? lid : null,
    aiDisclosed: !!f.aiUsed,
  };
}

async function linkedOptions() {
  const q = { pageSize: 100 };
  const [ses, spk, par] = await Promise.all([
    httpList(adminPath('/sessions'), { query: q }).catch(() => ({ items: [] })),
    httpList(adminPath('/speakers'), { query: q }).catch(() => ({ items: [] })),
    httpList(adminPath('/partners'), { query: q }).catch(() => ({ items: [] })),
  ]);
  const name = (x) => x?.en || x?.ar || '';
  return [
    { value: 'event:', label: 'Event · whole event' },
    ...ses.items.map((r) => ({ value: `session:${r.id}`, label: `Session · ${name(r.title)}` })),
    ...spk.items.map((r) => ({ value: `speaker:${r.id}`, label: `Speaker · ${name(r.fullName)}` })),
    ...par.items.map((r) => ({ value: `partner:${r.id}`, label: `Exhibitor · ${name(r.name)}` })),
  ];
}

/** Resolve a 202/200 AI job: poll until it succeeds or fails. */
async function waitJob(job, id) {
  let j = job;
  for (let i = 0; i < 20 && ['queued', 'running'].includes(j.status); i += 1) {
    await new Promise((r) => setTimeout(r, 700));
    j = await http(adminPath(`/ai-jobs/${j.id}`));
  }
  if (j.status !== 'succeeded') throw new ApiError(422, { error: { code: 'AI_JOB_FAILED', message: j.error?.message || j.error || 'AI suggestions could not be produced. Write the text yourself or try again.' } });
  return j;
}

const detailToVersions = (n) => {
  const published = n.versions.filter((v) => ['published', 'corrected'].includes(v.status));
  const first = [...published].pop();
  const last = published[0];
  const clock = (iso) => fmtAt(iso);
  const rows = n.versions.map((v) => ({
    v: `v${v.version}`, status: STATUS_LABEL[v.status] || v.status, editedBy: v.editedBy || '—',
    publishedBy: ['published', 'corrected'].includes(v.status) ? (v.editedBy || '—') : '—', at: clock(v.at), ai: v.aiAssisted ? 'AI assisted' : '—',
  }));
  const record = [
    ['Author', n.author?.name || n.authorLabel || '—'],
    ['First published', first ? clock(first.at) : '—'],
    ['Last published', last ? clock(last.at) : '—'],
    ['Published by', last?.editedBy || '—'],
    ['Feed', feedLabel(n.feed)],
  ];
  if (n.status === 'retracted') record.push(['Retracted', `${fmtAt(n.retractedAt)} · ${n.retractReason || ''}`]);
  const audience = n.audience?.all ? 'all attendees' : 'selected pass types';
  return {
    id: n.id, title: n.title?.en || n.title?.ar, status: STATUS_LABEL[n.status], statusKey: n.status, version: n.version,
    subtitle: `${TYPE_LABEL[n.type] || n.type} · ${STATUS_LABEL[n.status]} v${n.version} · ${feedLabel(n.feed)} · ${audience}`,
    versions: rows, record, contentEn: n.body?.en || n.excerpt?.en || '—', contentAr: n.body?.ar || n.excerpt?.ar || '—',
  };
};

const feedCounts = async () => {
  const [a, b] = await Promise.all(['operational', 'event_news'].map((feed) => httpList(adminPath('/news'), { query: { feed, pageSize: 1 } })));
  return { ops: a.meta?.total ?? 0, event: b.meta?.total ?? 0 };
};

const staticMeta = {
  ...newsMock,
  types: NEWS_TYPES,
  categories: ['Speakers', 'Logistics', 'Agenda', 'Sponsors', 'General'],
  retractReasons: newsMock.retractReasons,
};

export const newsApi = {
  meta: staticMeta,
  /** GET /admin/events/:id/news → { total, rows, counts: {status: n}, feedCounts } */
  list: source({
    mock: ({ feed, status, q, type, lang, page = 1, pageSize = 5 } = {}) => {
      let rows = newsMock.items;
      if (q) rows = rows.filter((r) => `${r.title} ${r.author} ${r.source}`.toLowerCase().includes(q.toLowerCase()));
      if (type) rows = rows.filter((r) => r.type === type);
      if (lang) rows = rows.filter((r) => (lang === 'EN' ? r.lang === 'EN' : r.lang.includes(lang)));
      if (status) rows = rows.filter((r) => r.status.toLowerCase() === status);
      if (feed && feed !== 'all') rows = rows.filter((r) => FEED_TYPES[feed].includes(r.type));
      const counts = Object.fromEntries(STATUS_KEYS.map((k) => [k, newsMock.items.filter((r) => r.status.toLowerCase() === k).length]));
      return { total: rows.length, rows: rows.slice((page - 1) * pageSize, page * pageSize), counts, feedCounts: newsMock.feedCounts };
    },
    api: async ({ feed, status, q, type, category, lang, page = 1, pageSize = 10 } = {}) => {
      const query = { page, pageSize, status, q, category, language: lang ? lang.toLowerCase() : undefined, type: TYPE_VALUE[type], feed: FEED_KEY[feed] };
      const [list, fc] = await Promise.all([httpList(adminPath('/news'), { query }), feedCounts()]);
      return { total: list.meta?.total ?? list.items.length, rows: list.items.map(toRow), counts: list.counts || {}, feedCounts: fc };
    },
  }),
  /** Item for the editor ('new' = blank draft). */
  getDraft: source({
    mock: (id) => (id === 'new' ? blankDraft : newsDetail.draft),
    api: async (id) => {
      const opts = await linkedOptions();
      if (id === 'new') {
        return toDraft({ id: 'new', feed: 'event_news', type: 'speaker_spotlight', status: 'draft', version: 1, title: {}, excerpt: {}, body: {}, linkedRecord: null, updatedAt: new Date().toISOString(), authorLabel: sessionStore.load()?.user?.name }, opts);
      }
      return toDraft(await http(adminPath(`/news/${id}`)), opts);
    },
  }),
  getPublished: source({ mock: () => newsDetail.published, api: async (id) => detailToVersions(await http(adminPath(`/news/${id}`))) }),

  /** Create (id 'new') or patch a draft. Returns the saved draft. Throws ApiError (422 details -> fields). */
  save: source({
    mock: (id, body) => Promise.resolve({ ok: true, id, body }),
    api: async (id, f) => {
      const saved = id === 'new'
        ? await http(adminPath('/news'), { method: 'POST', body: { ...toBody(f), body: { en: f.bodyEn || '', ar: f.bodyAr || '' } } })
        : await http(adminPath(`/news/${id}`), { method: 'PATCH', body: toBody(f) });
      return { id: saved.id, status: saved.status };
    },
  }),
  /** Save, then walk the approval workflow (submit → approve → publish) until the item is live. */
  publish: source({
    mock: (id) => Promise.resolve({ ok: true, id }),
    api: async (id, f) => {
      const { id: realId, status } = await newsApi.save(id, f);
      const step = (name) => http(adminPath(`/news/${realId}/${name}`), { method: 'POST', body: name === 'approve' ? { note: 'Approved from the editor' } : undefined });
      let st = status;
      if (st === 'draft') { await step('submit'); st = 'review'; }
      if (st === 'review') { await step('approve'); st = 'approved'; }
      if (st === 'scheduled' || st === 'approved') await step('publish');
      return { ok: true, id: realId };
    },
  }),
  /** Publish a correction to a live item (needs a note). */
  correct: source({
    mock: (id) => Promise.resolve({ ok: true, id }),
    api: (id, f, note) => {
      const { title, excerpt } = toBody(f);
      return http(adminPath(`/news/${id}/correct`), { method: 'POST', body: { title, excerpt, note } });
    },
  }),
  // GAP: the backend has no delete/discard endpoint for news drafts; the editor only offers it for unsaved items.
  remove: (id) => Promise.resolve({ ok: true, id }),
  retract: source({
    mock: (id, reason) => Promise.resolve({ ok: true, id, reason }),
    api: (id, reason) => http(adminPath(`/news/${id}/retract`), { method: 'POST', body: { reason } }),
  }),

  /** AI draft assist: runs the job on the saved item and inserts the chosen suggestion server-side. Returns refreshed form values. */
  assist: source({
    mock: async (id, kind) => {
      const sg = newsDetail.suggestions;
      return kind === 'excerpt' ? { excerptEn: sg.excerptEn } : { headlineAr: sg.headlineAr, excerptAr: sg.excerptAr };
    },
    api: async (id, kind) => {
      const tasks = kind === 'excerpt' ? ['summary'] : ['translate'];
      const fields = kind === 'excerpt' ? ['excerpt'] : ['translation'];
      const job = await waitJob(await http(adminPath(`/news/${id}/ai-enrich`), { method: 'POST', body: { tasks }, headers: { 'Idempotency-Key': newIdempotencyKey() } }));
      const sug = job.output?.suggestions || {};
      if (!sug.excerpt && !sug.translation) throw new ApiError(422, { error: { code: 'NOTHING_TO_INSERT', message: 'The assistant had nothing to suggest for this item. Add some text first.' } });
      const n = await http(adminPath(`/news/${id}/ai-suggestions/${job.id}/insert`), { method: 'POST', body: { fields } });
      return { headlineEn: n.title?.en || '', headlineAr: n.title?.ar || '', excerptEn: n.excerpt?.en || '', excerptAr: n.excerpt?.ar || '', aiUsed: true, version: n.version };
    },
  }),
};

export const NEWS_LINK_LABEL = LINK_LABEL;

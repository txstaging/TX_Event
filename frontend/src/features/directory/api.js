import { http, httpList, adminPath, source } from '@/lib/api';
import { localDate, localTime, timeAgo } from '@/lib/tz';
import { speakersMock, speakerProfile, partnersMock, partnerProfile, importMock } from './mock';

// In-memory state so create / delete behave in the demo (mock mode only).
let speakers = [...speakersMock];
let partners = [...partnersMock];

// ── shared helpers ──────────────────────────────────────────
const text = (v) => (v && typeof v === 'object' ? v.en || v.ar || '' : v || '');
const STATUS = { published: 'Published', draft: 'Draft' };
export const SPEAKER_ROLES = [{ value: 'speaker', label: 'Speaker' }, { value: 'mentor', label: 'Mentor' }, { value: 'investor', label: 'Investor' }, { value: 'jury', label: 'Jury' }, { value: 'moderator', label: 'Moderator' }];
const roleLabel = (k) => SPEAKER_ROLES.find((r) => r.value === k)?.label || k;
export const PARTNER_KINDS = [{ value: 'sponsor', label: 'Sponsor' }, { value: 'exhibitor', label: 'Exhibitor' }, { value: 'investor_partner', label: 'Investor partner' }];
const kindLabel = (k) => PARTNER_KINDS.find((r) => r.value === k)?.label || k;
const CONTACT_ACCESS = { admin: 'Admin', representative: 'Representative' };
export const CONTACT_ACCESS_OPTIONS = Object.entries(CONTACT_ACCESS).map(([value, label]) => ({ value, label }));

/** 'EN · AR' / 'EN only' / 'AR only' / 'No content' for the languages that have content. */
const contentLabel = (langs) => (langs.length === 2 ? 'EN · AR' : langs.length === 1 ? `${langs[0].toUpperCase()} only` : 'No content');
const langsOf = (...fields) => ['en', 'ar'].filter((l) => fields.every((f) => f && f[l] && String(f[l]).trim()));

let zoneFor = null; let zonePromise = null;
function eventZone() {
  const path = adminPath();
  if (zoneFor !== path) { zoneFor = path; zonePromise = http(path).then((e) => e.timezone || 'Africa/Cairo').catch(() => 'Africa/Cairo'); }
  return zonePromise;
}
const editedLine = (by, at) => `${by?.name || '—'} · ${timeAgo(at)}`;
const orNull = (v) => (v && String(v).trim() ? String(v).trim() : null);

// ── adapters ────────────────────────────────────────────────
const adaptSpeakerRow = (r) => ({
  id: r.id, name: text(r.fullName), role: roleLabel(r.role), titleCompany: [text(r.title), r.company].filter(Boolean).join(' · ') || '—',
  sessions: Array.from({ length: r.sessionsCount || 0 }), content: contentLabel(r.languages || []), status: STATUS[r.status] || r.status,
  edited: editedLine(r.editedBy, r.lastEditedAt),
});

async function adaptSpeakerDetail(r) {
  const tz = await eventZone();
  const created = (r.revisions || []).find((x) => x.action === 'created');
  return {
    id: r.id, nameEn: r.fullName?.en || '', nameAr: r.fullName?.ar || '', role: r.role, jobTitle: r.title?.en || '', titleAr: r.title?.ar || '', company: r.company || '',
    website: r.websiteUrl || '', bioEn: r.bio?.en || '', bioAr: r.bio?.ar || '', status: STATUS[r.status] || r.status, version: r.version,
    authoredBy: timeAgo(created?.at || r.createdAt), lastEdited: editedLine(r.editedBy, r.lastEditedAt), before: r.revisions?.[1] ? timeAgo(r.revisions[1].at) : '—',
    photo: r.photoUrl || '',
    sessions: (r.sessions || []).map((x) => ({ id: x.id, title: text(x.title), status: STATUS[x.status] || (x.status === 'cancelled' ? 'Cancelled' : x.status), when: `${localDate(x.startsAt, tz)} · ${localTime(x.startsAt, tz)}`, room: roleLabel(x.role) })),
  };
}

const adaptPartnerRow = (r) => ({
  id: r.id, name: text(r.name), type: kindLabel(r.kind), typeKey: r.kind, category: [r.category, r.tier].filter(Boolean).join(' · ') || '—', categoryKey: r.category || '',
  booth: r.booth?.code || (r.kind === 'exhibitor' ? 'Booth TBD' : '—'), contacts: r.contactsCount ?? 0, content: contentLabel(langsOf(r.name, r.description)), status: STATUS[r.status] || r.status,
});

const adaptPartnerDetail = (r) => ({
  id: r.id, nameEn: r.name?.en || '', nameAr: r.name?.ar || '', type: r.kind, category: r.category || '', tier: r.tier || '', booth: r.booth?.code || '', boothId: r.boothId || null,
  website: r.websiteUrl || '', descEn: r.description?.en || '', descAr: r.description?.ar || '', status: STATUS[r.status] || r.status, version: r.version,
  createdAt: r.createdAt, updatedAt: r.updatedAt, publishedAt: r.publishedAt,
  contacts: (r.contacts || []).map((c) => ({ id: c.id, name: c.name, email: c.email, access: CONTACT_ACCESS[c.access] || c.access, accessKey: c.access })),
});

const paged = (res) => ({ items: res.items, total: res.meta?.total ?? res.items.length });
/** Run publish after a save; a failure of the second step must not lose the id of the saved record. */
async function publishAfter(path, id, publish, wasPublished) {
  if (!publish || wasPublished) return null;
  try { await http(`${path}/${id}/publish`, { method: 'POST' }); return null; } catch (err) { return err; }
}

const mockPage = (rows, { page = 1, pageSize = 10 } = {}) => ({ items: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length });

export const directoryApi = {
  // ── speakers ───────────────────────────────────────────────
  speakers: source({
    mock: (params) => mockPage(speakers, params),
    api: async (params = {}) => { const r = paged(await httpList(adminPath('/speakers'), { query: { pageSize: 10, ...params } })); return { ...r, items: r.items.map(adaptSpeakerRow) }; },
  }),
  speaker: source({ mock: (id) => (id === 'new' ? null : { ...speakerProfile, id, role: 'mentor' }), api: async (id) => adaptSpeakerDetail(await http(adminPath(`/speakers/${id}`))) }),
  deleteSpeaker: source({
    mock: (id) => { speakers = speakers.filter((s) => s.id !== id); return { ok: true }; },
    api: (id) => http(adminPath(`/speakers/${id}`), { method: 'DELETE' }),
  }),
  unpublishSpeaker: source({ mock: () => ({ ok: true }), api: (id) => http(adminPath(`/speakers/${id}/unpublish`), { method: 'POST' }) }),
  /** Create/update; resolves { id, publishError }. */
  saveSpeaker: source({
    mock: (v) => ({ id: v.id || `spk-${Date.now()}`, publishError: null }),
    api: async (v, { publish = false } = {}) => {
      const body = {
        fullName: { en: orNull(v.nameEn), ar: orNull(v.nameAr) }, role: v.role, title: { en: orNull(v.jobTitle), ar: orNull(v.titleAr) }, company: orNull(v.company),
        bio: { en: orNull(v.bioEn), ar: orNull(v.bioAr) }, websiteUrl: orNull(v.website),
      };
      const saved = v.id ? await http(adminPath(`/speakers/${v.id}`), { method: 'PATCH', body }) : await http(adminPath('/speakers'), { method: 'POST', body });
      return { id: saved.id, publishError: await publishAfter(adminPath('/speakers'), saved.id, publish, saved.status === 'published') };
    },
  }),

  // ── partners ───────────────────────────────────────────────
  partners: source({
    mock: (params) => mockPage(partners, params),
    api: async (params = {}) => { const r = paged(await httpList(adminPath('/partners'), { query: { pageSize: 10, ...params } })); return { ...r, items: r.items.map(adaptPartnerRow) }; },
  }),
  /** Tab counts + the distinct categories (for the filter). */
  facets: source({
    mock: () => ({ speakers: speakers.length, partners: partners.length, categories: [...new Set(partners.map((p) => p.category).filter((c) => c !== '—'))] }),
    api: async () => {
      const [s, p] = await Promise.all([httpList(adminPath('/speakers'), { query: { pageSize: 1 } }), httpList(adminPath('/partners'), { query: { pageSize: 200 } })]);
      return { speakers: s.meta?.total ?? s.items.length, partners: p.meta?.total ?? p.items.length, categories: [...new Set(p.items.map((x) => x.category).filter(Boolean))] };
    },
  }),
  partner: source({ mock: (id) => (id === 'new' ? null : { ...partnerProfile, id }), api: async (id) => adaptPartnerDetail(await http(adminPath(`/partners/${id}`))) }),
  deletePartner: source({
    mock: (id) => { partners = partners.filter((p) => p.id !== id); return { ok: true }; },
    api: (id) => http(adminPath(`/partners/${id}`), { method: 'DELETE' }),
  }),
  unpublishPartner: source({ mock: () => ({ ok: true }), api: (id) => http(adminPath(`/partners/${id}/unpublish`), { method: 'POST' }) }),
  savePartner: source({
    mock: (v) => ({ id: v.id || `ptn-${Date.now()}`, publishError: null }),
    api: async (v, { publish = false } = {}) => {
      // The booth is typed as a code: reuse the booth with that code or create it.
      let boothId = null;
      const code = v.booth?.trim();
      if (code) {
        const booths = await http(adminPath('/booths'));
        boothId = booths.find((b) => b.code.toLowerCase() === code.toLowerCase())?.id || (await http(adminPath('/booths'), { method: 'POST', body: { code } })).id;
      }
      const body = {
        kind: v.type || undefined, name: { en: orNull(v.nameEn), ar: orNull(v.nameAr) }, category: orNull(v.category), tier: orNull(v.tier), boothId,
        websiteUrl: orNull(v.website), description: { en: orNull(v.descEn), ar: orNull(v.descAr) },
      };
      const saved = v.id ? await http(adminPath(`/partners/${v.id}`), { method: 'PATCH', body }) : await http(adminPath('/partners'), { method: 'POST', body });
      return { id: saved.id, publishError: await publishAfter(adminPath('/partners'), saved.id, publish, saved.status === 'published') };
    },
  }),
  addContact: source({
    mock: (partnerId, c) => ({ contact: { id: `c${Date.now()}`, ...c } }),
    api: (partnerId, c) => http(adminPath(`/partners/${partnerId}/contacts`), { method: 'POST', body: { name: c.name.trim(), email: c.email.trim(), access: c.access, invite: !!c.invite } }),
  }),
  removeContact: source({ mock: () => null, api: (partnerId, contactId) => http(adminPath(`/partners/${partnerId}/contacts/${contactId}`), { method: 'DELETE' }) }),

  // ── import (IM-01) ─────────────────────────────────────────
  /** Validate a CSV of `kind` ('speakers' | 'partners') without saving. */
  validateImport: source({
    mock: () => ({ total: importMock.file.rows, summary: importMock.summary, skipped: importMock.skipped }),
    api: async (kind, csv) => {
      const r = await http(adminPath('/import/validate'), { method: 'POST', body: { kind, csv } });
      return {
        total: r.counts.total,
        summary: { valid: r.counts.valid, duplicates: r.counts.duplicates, missing: r.counts.missing, unsafe: r.counts.unsafe, invalid: r.counts.invalid },
        skipped: r.skipped.map((x) => {
          const dup = x.problems.every((p) => p.code === 'duplicate');
          const LABEL = { duplicate: 'Duplicate', missing: 'Missing mandatory', unsafe_link: 'Unsafe link', invalid: 'Invalid value' };
          return { row: x.row, name: x.name || '—', problem: [...new Set(x.problems.map((p) => LABEL[p.code] || p.code))].join(' · '), tone: dup ? 'warning' : 'error', detail: x.problems.map((p) => p.message).join(' · ') };
        }),
      };
    },
  }),
  commitImport: source({ mock: () => ({ inserted: importMock.summary.valid }), api: (kind, csv) => http(adminPath('/import/commit'), { method: 'POST', body: { kind, csv, mode: 'valid_only' } }) }),
};

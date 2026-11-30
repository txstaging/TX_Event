import { DATA_SOURCE, http, httpList } from '@/lib/api';
import { rangeIn, dateIn } from '@/lib/datetime';
import { organizationsMock, platformEventsMock } from './mock';

// In-memory copies so create / hide / delete work in mock mode.
let orgs = [...organizationsMock];
let events = [...platformEventsMock];
const later = (fn) => new Promise((r) => setTimeout(() => r(fn()), 250));
const useApi = DATA_SOURCE === 'api';
const cap = (s = '') => s.charAt(0).toUpperCase() + s.slice(1);
const txt = (v) => (v && typeof v === 'object' ? v.en || v.ar : v);
const initialsOf = (n = '') => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '··';

const OWNER_ACCOUNT = { active: 'Active', invited: 'Not signed in yet', disabled: 'Disabled' };
const adaptOrg = (o) => ({
  id: o.id, name: txt(o.name), initials: initialsOf(txt(o.name)), owner: o.owner?.fullName || o.owner?.email || '—', ownerEmail: o.owner?.email,
  events: o.eventCount ?? 0, team: o.teamCount ?? 0, status: o.status,
  account: o.status === 'disabled' ? 'Organization disabled' : OWNER_ACCOUNT[o.owner?.status] || 'Active', created: dateIn(o.createdAt),
});
const adaptEvent = (e) => ({
  id: e.id, name: txt(e.name), org: e.organization?.name || '—', orgId: e.organizationId, dates: rangeIn(e.startsAt, e.endsAt, e.timezone), status: cap(e.status),
  visibility: e.hiddenByPlatform ? 'Hidden' : e.status === 'draft' ? 'Not published' : 'Visible',
});

export const platformApi = {
  /** → { items, total } (search is server-side; the owner-account filter is applied by the page). */
  organizations: ({ q } = {}) => (useApi
    ? httpList('/platform/organizations', { query: { q: q?.trim() || undefined, pageSize: 100 } }).then((r) => ({ items: r.items.map(adaptOrg), total: r.meta?.total ?? r.items.length }))
    : later(() => ({ items: [...orgs], total: orgs.length }))),
  createOrganizer: (b) => (useApi
    ? http('/platform/organizations', { method: 'POST', body: { name: b.organizationName, ownerName: b.ownerName.trim(), ownerEmail: b.ownerEmail } }).then((r) => adaptOrg({ ...r.organization, owner: r.owner, eventCount: 0, teamCount: 1 }))
    : later(() => {
      const o = { id: `org-${Date.now()}`, name: b.organizationName, initials: b.organizationName.slice(0, 2).toUpperCase(), owner: b.ownerName || b.ownerEmail, events: 0, team: 0, account: 'Not signed in yet', created: 'Today' };
      orgs = [...orgs, o];
      return o;
    })),
  setOrgStatus: (id, status) => (useApi
    ? http(`/platform/organizations/${id}`, { method: 'PATCH', body: { status } })
    : later(() => { orgs = orgs.map((o) => (o.id === id ? { ...o, account: status === 'disabled' ? 'Organization disabled' : 'Active' } : o)); })),
  /** → { items, total } with server-side search / organization / status / visibility filters and paging. */
  events: ({ q, organizationId, status, visibility, page, pageSize } = {}) => (useApi
    ? httpList('/platform/events', { query: {
      q: q?.trim() || undefined, organizationId: organizationId || undefined, page, pageSize,
      status: status ? status.toLowerCase() : visibility === 'Not published' ? 'draft' : undefined,
      visibility: visibility === 'Hidden' ? 'hidden' : visibility === 'Visible' ? 'visible' : undefined,
    } }).then((r) => ({ items: r.items.map(adaptEvent), total: r.meta?.total ?? r.items.length }))
    : later(() => ({ items: [...events], total: events.length }))),
  setVisibility: (id, visibility) => (useApi
    ? http(`/platform/events/${id}/${visibility === 'Hidden' ? 'hide' : 'show'}`, { method: 'POST' }) // GAP: the backend does not store the hide reason
    : later(() => { events = events.map((e) => (e.id === id ? { ...e, visibility } : e)); })),
  remove: (id) => (useApi
    ? http(`/platform/events/${id}`, { method: 'DELETE' })
    : later(() => { events = events.filter((e) => e.id !== id); })),
};

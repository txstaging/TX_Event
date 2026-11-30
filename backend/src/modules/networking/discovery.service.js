'use strict';

/** Manual people search (NW-001, AIM-018). Independent of AI matching and works with sparse profiles (UAT-18). */
const { forbidden } = require('../../shared/errors');
const people = require('./people.service');

const has = (list, wanted) => (list || []).some((x) => String(x).trim().toLowerCase() === wanted.trim().toLowerCase());

function matches(candidate, f) {
  const prof = candidate.profile;
  if (f.sector && !has(prof && prof.sectors, f.sector)) return false;
  if (f.interest && !has(prof && prof.interests, f.interest)) return false;
  if (f.language && !has(prof && prof.languages, f.language)) return false;
  if (f.role && !(prof && prof.networkingRole === f.role)) return false;
  if (!f.q) return true;
  const person = people.publicPerson(candidate);
  const hay = [person.displayName, person.company, person.jobTitle, person.bio, ...person.sectors, ...person.interests].filter(Boolean).join(' ').toLowerCase();
  return hay.includes(f.q.toLowerCase());
}

async function search(event, user, filters, { page = 1, pageSize = 20 }) {
  const policy = await people.getPolicy(event.id);
  const [pool, blocked] = await Promise.all([people.loadPool(event.id, policy), people.blockedWith(user.id)]);
  const viewer = pool.get(user.id);
  if (!viewer) throw forbidden('You need an active ticket to use networking', 'NOT_ELIGIBLE');
  if (!viewer.networking) throw forbidden('Turn on networking consent to find people', 'NETWORKING_CONSENT_REQUIRED');
  if (!viewer.flags.discoverable) throw forbidden('Your pass does not include networking', 'PASS_NOT_ELIGIBLE');

  const found = [...pool.values()]
    .filter((c) => people.canDiscover(viewer, c, blocked) && matches(c, filters))
    .map((c) => ({ ...people.publicPerson(c), canRequestMeeting: people.canMeet(viewer, c) }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.userId.localeCompare(b.userId));
  const start = (page - 1) * pageSize;
  return { rows: found.slice(start, start + pageSize), total: found.length };
}

module.exports = { search };

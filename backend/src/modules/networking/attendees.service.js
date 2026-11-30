'use strict';

/**
 * Attendee list of an event space (mobile M-11g «الحضور», M-11h profile sheet).
 *
 * ONE rule decides who is listed (`visibleIds`):
 *   - the person may enter the event space (active / checked-in ticket, or accepted volunteer), AND
 *   - their master switch `User.attendeeListVisible` is on (M-14c), AND
 *   - their current `attendee_list` consent for THIS event is granted, AND
 *   - the account is active and not deleted.
 * Blocks (NW-006) hide people from each other in both directions. This list is independent of the networking
 * consent / professional profile: it only shows name, job title, company, photo, bio and interests — never e-mail,
 * phone or tickets. There are no private messages (`canMessage: false`).
 *
 * `countVisible` is the documented contract used by the event-space overview (agenda/space.service).
 */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const { pick } = require('../../shared/i18n');
const { notFound } = require('../../shared/errors');
const { isUuid } = require('../../shared/middleware/guard');
const { accessUserIds, volunteerIds } = require('../../shared/middleware/eventAccess');
const people = require('./people.service');

const PUBLIC_EVENT_STATUSES = [C.EVENT_STATUS.PUBLISHED, C.EVENT_STATUS.OPEN, C.EVENT_STATUS.CLOSED];
const LISTABLE = { attendeeListVisible: true, deletedAt: null, status: C.USER_STATUS.ACTIVE };
const CARD_ATTRIBUTES = ['id', 'fullName', 'headline', 'company', 'avatarUrl'];

const likePattern = (q) => `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
const norm = (v) => String(v || '').trim().toLowerCase();

/** Ids of everyone listed for the event (see the rule at the top of this file). */
async function visibleIds(eventId) {
  const access = await accessUserIds(eventId);
  if (!access.size) return new Set();
  const consents = await models.ConsentRecord.findAll({
    where: { eventId, purpose: C.CONSENT_PURPOSE.ATTENDEE_LIST, isCurrent: true, granted: true, userId: { [Op.in]: [...access] } },
    attributes: ['userId'],
  });
  if (!consents.length) return new Set();
  const users = await models.User.findAll({ where: { id: { [Op.in]: consents.map((c) => c.userId) }, ...LISTABLE }, attributes: ['id'] });
  return new Set(users.map((u) => u.id));
}

/** «788 حاضرًا» — the number of people listed for the event. */
const countVisible = async (eventId) => (await visibleIds(eventId)).size;

const card = (u, volunteers) => ({
  id: u.id,
  fullName: u.fullName,
  jobTitle: u.headline || null,
  company: u.company || null,
  avatarUrl: u.avatarUrl || null,
  isVolunteer: volunteers.has(u.id),
});

/** M-11g list: everyone listed (the caller included when visible), minus people blocked either way. */
async function list(event, viewer, { q, page = 1, pageSize = 20 }) {
  const [visible, blocked] = await Promise.all([visibleIds(event.id), people.blockedWith(viewer.id)]);
  const ids = [...visible].filter((id) => !blocked.has(id));
  const where = { id: { [Op.in]: ids } };
  if (q) {
    const like = { [Op.iLike]: likePattern(q) };
    where[Op.or] = [{ fullName: like }, { headline: like }, { company: like }];
  }
  const { rows, count } = ids.length
    ? await models.User.findAndCountAll({ where, attributes: CARD_ATTRIBUTES, order: [['fullName', 'ASC'], ['id', 'ASC']], limit: pageSize, offset: (page - 1) * pageSize })
    : { rows: [], count: 0 };
  const volunteers = await volunteerIds(event.id, rows.map((u) => u.id));
  return {
    rows: rows.map((u) => ({ ...card(u, volunteers), isMe: u.id === viewer.id })),
    filtered: count,
    total: ids.length,
    me: { visible: visible.has(viewer.id) },
  };
}

// ── suggestions ─────────────────────────────────────────────
function sharedLabel(count, lang) {
  if (lang !== 'ar') return `${count} shared interests`;
  if (count === 2) return 'اهتمامان مشتركان';
  return count <= 10 ? `${count} اهتمامات مشتركة` : `${count} اهتمامًا مشتركًا`;
}
const fieldLabel = (field, lang) => (lang === 'ar' ? `مجال ${field}` : `Same field: ${field}`);

/**
 * M-11g «مقترحون لك» — «على أساس الاهتمامات المشتركة والوظائف القريبة».
 * Ranking: number of shared interests (catalogue interests both people picked), then the same job title, then name.
 *   2+ shared interests → { type: 'shared_interests', count, label: «3 اهتمامات مشتركة» }
 *   exactly one         → { type: 'same_field', count: 1, field, label: «مجال التسويق» }   (the interest is the field)
 *   same job title only → { type: 'same_field', field, label: «مجال …» }
 * People with nothing in common are not suggested. The caller and blocked people are never included.
 */
async function suggested(event, viewer, { limit = 6 }, lang) {
  const [visible, blocked] = await Promise.all([visibleIds(event.id), people.blockedWith(viewer.id)]);
  const candidates = [...visible].filter((id) => id !== viewer.id && !blocked.has(id));
  if (!candidates.length) return [];

  const mineLinks = await models.UserInterest.findAll({ where: { userId: viewer.id }, attributes: ['interestId'] });
  const interests = mineLinks.length ? await models.Interest.findAll({ where: { id: { [Op.in]: mineLinks.map((l) => l.interestId) }, active: true } }) : [];
  const interestBy = new Map(interests.map((i) => [i.id, i]));
  const links = interestBy.size ? await models.UserInterest.findAll({ where: { userId: { [Op.in]: candidates }, interestId: { [Op.in]: [...interestBy.keys()] } }, attributes: ['userId', 'interestId'] }) : [];
  const sharedBy = new Map();
  for (const l of links) sharedBy.set(l.userId, [...(sharedBy.get(l.userId) || []), l.interestId]);

  const job = norm(viewer.headline);
  const or = [];
  if (sharedBy.size) or.push({ id: { [Op.in]: [...sharedBy.keys()] } });
  if (job) or.push(sequelize.where(sequelize.fn('lower', sequelize.fn('trim', sequelize.col('headline'))), job));
  if (!or.length) return [];
  const users = await models.User.findAll({ where: { id: { [Op.in]: candidates }, [Op.or]: or }, attributes: CARD_ATTRIBUTES });

  const ranked = users
    .map((u) => ({ u, shared: sharedBy.get(u.id) || [], sameJob: Boolean(job) && norm(u.headline) === job }))
    .sort((a, b) => b.shared.length - a.shared.length || Number(b.sameJob) - Number(a.sameJob) || a.u.fullName.localeCompare(b.u.fullName) || a.u.id.localeCompare(b.u.id))
    .slice(0, limit);
  const volunteers = await volunteerIds(event.id, ranked.map((r) => r.u.id));

  return ranked.map(({ u, shared }) => {
    let reason;
    if (shared.length >= 2) reason = { type: 'shared_interests', count: shared.length, label: sharedLabel(shared.length, lang) };
    else {
      const field = shared.length ? pick(interestBy.get(shared[0]).name, lang, event.defaultLanguage).text : u.headline.trim();
      reason = { type: 'same_field', ...(shared.length ? { count: 1 } : {}), field, label: fieldLabel(field, lang) };
    }
    return { ...card(u, volunteers), reason };
  });
}

// ── profile sheet ───────────────────────────────────────────
/** M-11h. 404 unless that person is listed for this event (and not blocked either way); the caller may open their own. */
async function profile(event, viewer, userId, lang) {
  if (!isUuid(userId)) throw notFound('Attendee');
  if (userId !== viewer.id) {
    const [visible, blocked] = await Promise.all([visibleIds(event.id), people.blockedWith(viewer.id)]);
    if (!visible.has(userId) || blocked.has(userId)) throw notFound('Attendee');
  }
  const user = await models.User.findByPk(userId, { attributes: [...CARD_ATTRIBUTES, 'bio'] });
  if (!user) throw notFound('Attendee');

  const [links, mineLinks, volunteers, attended] = await Promise.all([
    models.UserInterest.findAll({ where: { userId }, attributes: ['interestId'] }),
    models.UserInterest.findAll({ where: { userId: viewer.id }, attributes: ['interestId'] }),
    volunteerIds(event.id, [userId]),
    // other events this person actually attended (checked in) — public events only, never the tickets themselves
    models.Ticket.findAll({ where: { holderUserId: userId, status: C.TICKET_STATUS.CHECKED_IN, eventId: { [Op.ne]: event.id } }, attributes: ['eventId'], group: ['eventId'], raw: true }),
  ]);
  const mine = new Set(mineLinks.map((l) => l.interestId));
  const [interests, events] = await Promise.all([
    links.length ? models.Interest.findAll({ where: { id: { [Op.in]: links.map((l) => l.interestId) }, active: true }, order: [['sortOrder', 'ASC'], ['key', 'ASC']] }) : [],
    attended.length ? models.Event.findAll({ where: { id: { [Op.in]: attended.map((t) => t.eventId) }, hiddenByPlatform: false, status: { [Op.in]: PUBLIC_EVENT_STATUSES } }, order: [['startsAt', 'DESC']], limit: 20 }) : [],
  ]);
  const interestCards = interests.map((i) => ({ id: i.id, name: pick(i.name, lang, event.defaultLanguage).text, shared: userId !== viewer.id && mine.has(i.id) }));

  return {
    ...card(user, volunteers),
    bio: user.bio || null,
    isMe: userId === viewer.id,
    interests: interestCards,
    sharedInterestsCount: interestCards.filter((i) => i.shared).length,
    eventsAttended: events.map((e) => ({ id: e.id, name: pick(e.name, lang, e.defaultLanguage).text, city: e.city })),
    /** There are no private messages — people talk inside the event group. */
    canMessage: false,
  };
}

module.exports = { visibleIds, countVisible, list, suggested, profile };

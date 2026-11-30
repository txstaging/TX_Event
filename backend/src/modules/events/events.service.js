'use strict';

/**
 * Event lifecycle: create / edit / status machine / readiness / version history / public catalog.
 */
const { Op, fn, col: sqlCol, QueryTypes } = require('sequelize');
const { sequelize, models } = require('../../database');
const { conflict, unprocessable, forbidden, badRequest } = require('../../shared/errors');
const C = require('../../shared/constants');
const { pick, languagesOf } = require('../../shared/i18n');
const audit = require('../../shared/services/audit');
const bus = require('../../shared/bus');

const { Event, EventVersion, Organization, RoleAssignment, Registration, PassType, EntitlementRule, Venue, FaqItem, AIConfig, MatchingPolicy, SessionType, KnowledgeSource, Track } = models;

/** Fields that identify the event; frozen once the event is no longer a draft (EV-04: "only the schedule and speakers can change"). */
const LOCKED_WHEN_LIVE = ['slug', 'name', 'type', 'startsAt', 'endsAt', 'timezone', 'currency', 'defaultLanguage', 'fallbackLanguage'];

const SNAPSHOT_FIELDS = ['name', 'slug', 'shortDescription', 'description', 'goals', 'type', 'status', 'startsAt', 'endsAt', 'timezone', 'defaultLanguage', 'fallbackLanguage', 'currency', 'city', 'country', 'venueSummary', 'registrationCapacity', 'coverImageUrl', 'logoUrl', 'appIconUrl', 'brand', 'legalNotices', 'reEntryPolicy', 'settings'];
const snapshot = (event) => Object.fromEntries(SNAPSHOT_FIELDS.map((f) => [f, event[f]]));

const isLive = (event) => [C.EVENT_STATUS.PUBLISHED, C.EVENT_STATUS.OPEN, C.EVENT_STATUS.CLOSED].includes(event.status);

const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s-]/g, '').trim().replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '');

async function uniqueSlug(base, transaction) {
  const root = slugify(base) || 'event';
  let slug = root;
  for (let i = 2; await Event.count({ where: { slug }, paranoid: false, transaction }); i += 1) slug = `${root}-${i}`;
  return slug;
}

// ── Access scope ────────────────────────────────────────────
/** Which events can this user list? Org-wide roles see every event of the org; event roles see their events. */
async function visibilityWhere(user) {
  if (user.isPlatformAdmin) return {};
  const rows = await RoleAssignment.findAll({ where: { userId: user.id }, attributes: ['organizationId', 'eventId'] });
  const orgIds = [...new Set(rows.filter((r) => r.eventId === null).map((r) => r.organizationId))];
  const eventIds = rows.filter((r) => r.eventId).map((r) => r.eventId);
  const or = [];
  if (orgIds.length) or.push({ organizationId: { [Op.in]: orgIds } });
  if (eventIds.length) or.push({ id: { [Op.in]: eventIds } });
  return or.length ? { [Op.or]: or } : { id: null };
}

// ── Listing (EV-01) ─────────────────────────────────────────
async function listForUser(user, query, { limit, offset }) {
  const base = await visibilityWhere(user);
  const where = { ...base };
  const and = [];
  if (query.organizationId) and.push({ organizationId: query.organizationId });
  if (query.status) and.push({ status: { [Op.in]: query.status.split(',') } });
  if (query.city) and.push({ city: { [Op.iLike]: query.city } });
  if (query.from) and.push({ endsAt: { [Op.gte]: query.from } });
  if (query.to) and.push({ startsAt: { [Op.lte]: query.to } });
  if (query.q) and.push({ [Op.or]: [sequelize.where(sequelize.cast(sequelize.col('Event.name'), 'text'), { [Op.iLike]: `%${query.q}%` }), { city: { [Op.iLike]: `%${query.q}%` } }] });

  const { rows, count } = await Event.findAndCountAll({
    where: and.length ? { [Op.and]: [where, ...and] } : where,
    order: [['startsAt', 'DESC']],
    include: [{ model: Organization, as: 'organization', attributes: ['id', 'name'] }],
    limit,
    offset,
  });

  const ids = rows.map((e) => e.id);
  const regs = ids.length
    ? await Registration.findAll({ attributes: ['eventId', [fn('COUNT', sqlCol('id')), 'n']], where: { eventId: ids, status: 'completed' }, group: ['eventId'], raw: true })
    : [];
  const regBy = Object.fromEntries(regs.map((r) => [r.eventId, Number(r.n)]));

  const statusRows = await Event.findAll({ attributes: ['status', [fn('COUNT', sqlCol('id')), 'n']], where, group: ['status'], raw: true });
  const statusCounts = Object.fromEntries(Object.values(C.EVENT_STATUS).map((s) => [s, 0]));
  statusRows.forEach((r) => { statusCounts[r.status] = Number(r.n); });
  statusCounts.all = Object.values(statusCounts).reduce((a, b) => a + b, 0);

  return {
    count,
    statusCounts,
    rows: rows.map((e) => ({ ...serializeAdmin(e), registrations: { completed: regBy[e.id] || 0, capacity: e.registrationCapacity } })),
  };
}

function serializeAdmin(event) {
  const e = event.toJSON();
  return { ...e, languages: languagesOf(e.name).length ? [...new Set([...languagesOf(e.name), ...languagesOf(e.description)])] : [] };
}

// ── Create / provision ──────────────────────────────────────
/** Default reference data every new event starts with. Extend here when a business rule adds a mandatory default. */
const DEFAULT_SESSION_TYPES = [
  ['keynote', 'Keynote', 'كلمة رئيسية', 'first_come'],
  ['panel', 'Panel', 'حلقة نقاش', 'first_come'],
  ['talk', 'Talk', 'محاضرة', 'first_come'],
  ['workshop', 'Workshop', 'ورشة عمل', 'booking_required'],
  ['competition', 'Competition', 'مسابقة', 'first_come'],
  ['office_hours', 'Office hours', 'ساعات إرشاد', 'booking_required'],
  ['networking', 'Networking', 'تواصل', 'first_come'],
];

async function provision(event, transaction) {
  await SessionType.bulkCreate(DEFAULT_SESSION_TYPES.map(([key, en, ar, rule]) => ({ eventId: event.id, key, name: { en, ar }, defaultBookingRule: rule })), { transaction });
  await AIConfig.create({ eventId: event.id, budgetResetsAt: nextMonth() }, { transaction });
  await MatchingPolicy.create({ eventId: event.id }, { transaction });
  await KnowledgeSource.bulkCreate(
    C.values(C.KNOWLEDGE_SOURCE_TYPE).map((type) => ({
      eventId: event.id,
      type,
      included: type !== C.KNOWLEDGE_SOURCE_TYPE.EXHIBITORS,
      locked: type === C.KNOWLEDGE_SOURCE_TYPE.TICKET_RULES,
      usage: type === C.KNOWLEDGE_SOURCE_TYPE.TICKET_RULES ? 'backend_api_only' : type === C.KNOWLEDGE_SOURCE_TYPE.EXHIBITORS ? 'search_untrusted' : 'search_citations',
      freshnessRule: ['agenda', 'ticket_rules', 'news'].includes(type) ? 'live' : type === 'venue' ? 'daily' : type === 'info_pages' ? 'weekly' : 'live',
    })),
    { transaction },
  );
}

function nextMonth() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
}

async function createEvent(req, input) {
  const orgId = await resolveOrganization(req.user, input.organizationId);
  const org = await Organization.findByPk(orgId);
  const defaults = org.defaults || {};

  return sequelize.transaction(async (transaction) => {
    const slug = input.slug ? input.slug : await uniqueSlug(input.name.en || input.name.ar || 'event', transaction);
    if (input.slug && (await Event.count({ where: { slug }, paranoid: false, transaction }))) throw conflict('This slug is already used by another event', 'SLUG_IN_USE');

    const event = await Event.create(
      {
        ...input,
        organizationId: orgId,
        slug,
        status: C.EVENT_STATUS.DRAFT, // new events are always drafts (EV-03)
        timezone: input.timezone || defaults.timezone || 'Africa/Cairo',
        defaultLanguage: input.defaultLanguage || defaults.language || 'en',
        fallbackLanguage: input.fallbackLanguage || defaults.fallbackLanguage || 'ar',
        currency: input.currency || defaults.currency || 'EGP',
        brand: input.brand || defaults.brand || {},
        legalNotices: input.legalNotices || defaults.legalNotices || {},
        version: 1,
        createdBy: req.user.id,
        updatedBy: req.user.id,
      },
      { transaction },
    );
    await EventVersion.create({ eventId: event.id, version: 1, state: 'draft', snapshot: snapshot(event), editedBy: req.user.id, note: 'Created' }, { transaction });
    await provision(event, transaction);
    await audit.record(req, { action: 'event.created', eventId: event.id, organizationId: orgId, objectType: 'event', objectId: event.id, objectLabel: event.slug, after: snapshot(event), transaction });
    return event;
  });
}

/** Org owners create events in their org. A user with several orgs must say which one. */
async function resolveOrganization(user, requested) {
  if (user.isPlatformAdmin) {
    if (!requested) throw badRequest('organizationId is required for platform administrators');
    return requested;
  }
  const owned = await RoleAssignment.findAll({ where: { userId: user.id, eventId: null, role: C.ROLE.OWNER }, attributes: ['organizationId'] });
  const orgIds = owned.map((o) => o.organizationId);
  if (!orgIds.length) throw forbidden('Only an organizer owner can create events');
  if (requested) {
    if (!orgIds.includes(requested)) throw forbidden('You do not own that organization');
    return requested;
  }
  if (orgIds.length > 1) throw badRequest('organizationId is required because you belong to several organizations');
  return orgIds[0];
}

// ── Update ──────────────────────────────────────────────────
async function updateEvent(req, event, patch) {
  if (isLive(event) || event.status === C.EVENT_STATUS.ARCHIVED) {
    const touched = LOCKED_WHEN_LIVE.filter((f) => patch[f] !== undefined && JSON.stringify(patch[f]) !== JSON.stringify(event[f]));
    if (event.status === C.EVENT_STATUS.ARCHIVED) throw conflict('Archived events are read-only', 'EVENT_ARCHIVED');
    if (touched.length) throw conflict(`Published events can only change schedule and content. Locked: ${touched.join(', ')}`, 'EVENT_LOCKED', { fields: touched });
  }
  if (patch.slug && patch.slug !== event.slug && (await Event.count({ where: { slug: patch.slug, id: { [Op.ne]: event.id } }, paranoid: false }))) throw conflict('This slug is already used by another event', 'SLUG_IN_USE');
  const startsAt = patch.startsAt || event.startsAt;
  const endsAt = patch.endsAt || event.endsAt;
  if (endsAt <= startsAt) throw unprocessable('End must be after start', 'INVALID_DATES');

  return sequelize.transaction(async (transaction) => {
    const before = snapshot(event);
    await event.update({ ...patch, version: event.version + 1, updatedBy: req.user.id }, { transaction });
    const state = isLive(event) ? 'published' : 'draft';
    await EventVersion.create({ eventId: event.id, version: event.version, state, snapshot: snapshot(event), editedBy: req.user.id, publishedBy: state === 'published' ? req.user.id : null }, { transaction });
    if (state === 'published') await event.update({ publishedVersion: event.version }, { transaction });
    await audit.record(req, { action: 'event.updated', objectType: 'event', objectId: event.id, objectLabel: event.slug, before, after: snapshot(event), transaction });
    if (state === 'published') transaction.afterCommit(() => bus.emit('event.updated', { event, changes: Object.keys(patch), actor: req.user }));
    return event;
  });
}

// ── Status machine & readiness ──────────────────────────────
async function readiness(event) {
  const checks = [];
  const add = (key, ok, severity, message, details) => checks.push({ key, ok, severity, message, ...(details ? { details } : {}) });

  const tzOk = (() => { try { new Intl.DateTimeFormat('en', { timeZone: event.timezone }); return true; } catch { return false; } })();
  add('dates_valid', event.endsAt > event.startsAt && tzOk, 'blocking', 'Dates & time zone valid');

  const passes = await PassType.findAll({ where: { eventId: event.id, status: { [Op.ne]: C.PASS_STATUS.ARCHIVED } }, attributes: ['id', 'key'] });
  const ruleRows = passes.length ? await EntitlementRule.findAll({ attributes: ['passTypeId', [fn('COUNT', sqlCol('id')), 'n']], where: { eventId: event.id }, group: ['passTypeId'], raw: true }) : [];
  const withRules = new Set(ruleRows.map((r) => r.passTypeId));
  const incomplete = passes.filter((p) => !withRules.has(p.id)).map((p) => p.key);
  add('pass_types_complete', passes.length > 0 && incomplete.length === 0, 'blocking', `Pass types & rights complete (${passes.length})`, incomplete.length ? { incomplete } : undefined);

  const venues = await Venue.count({ where: { eventId: event.id, status: C.CONTENT_STATUS.PUBLISHED } });
  add('venue_published', venues > 0, 'blocking', 'At least one venue published');

  const legal = event.legalNotices || {};
  const legalOk = ['terms', 'privacy'].every((k) => legal[k] && legal[k].en && legal[k].ar);
  add('legal_notices', legalOk, 'blocking', 'Legal notices in English and Arabic');

  const overlaps = await sequelize.query(
    `SELECT a.id AS a, b.id AS b FROM sessions a JOIN sessions b
       ON a.room_id = b.room_id AND a.id < b.id AND a.event_id = b.event_id
      AND a.starts_at < b.ends_at AND b.starts_at < a.ends_at
    WHERE a.event_id = :eventId AND a.status <> 'cancelled' AND b.status <> 'cancelled'`,
    { replacements: { eventId: event.id }, type: QueryTypes.SELECT },
  );
  add('no_session_overlaps', overlaps.length === 0, 'blocking', 'No room/time overlaps between sessions', overlaps.length ? { pairs: overlaps.slice(0, 20) } : undefined);

  const faqs = await FaqItem.findAll({ where: { eventId: event.id, status: C.CONTENT_STATUS.PUBLISHED }, attributes: ['id', 'question', 'answer'] });
  const missing = faqs.filter((f) => languagesOf(f.question).length < 2 || languagesOf(f.answer).length < 2).length;
  add('faq_translations', missing === 0, 'warning', missing ? `${missing} FAQ item(s) missing a translation` : 'FAQ translations complete', missing ? { count: missing } : undefined);

  const blocking = checks.filter((c) => c.severity === 'blocking' && !c.ok);
  const warnings = checks.filter((c) => c.severity === 'warning' && !c.ok);
  return { ready: blocking.length === 0, passed: checks.filter((c) => c.ok).length, total: checks.length, blocking: blocking.length, warnings: warnings.length, checks };
}

async function changeStatus(req, event, to, note) {
  const from = event.status;
  if (from === to) return event;
  if (!C.canTransition(C.EVENT_TRANSITIONS, from, to)) throw conflict(`Cannot move an event from ${from} to ${to}`, 'INVALID_STATUS_TRANSITION', { allowed: C.EVENT_TRANSITIONS[from] });

  if (to === C.EVENT_STATUS.PUBLISHED) {
    const r = await readiness(event);
    if (!r.ready) throw unprocessable('Publishing is blocked until the readiness checks pass', 'PUBLISH_BLOCKED', r.checks.filter((c) => c.severity === 'blocking' && !c.ok));
  }
  if (to === C.EVENT_STATUS.DRAFT) {
    const sold = await models.Ticket.count({ where: { eventId: event.id, status: { [Op.in]: ['active', 'checked_in', 'pending'] } } });
    if (sold) throw conflict('This event already has tickets, so it cannot go back to draft', 'HAS_TICKETS');
  }

  return sequelize.transaction(async (transaction) => {
    const patch = { status: to, updatedBy: req.user.id, version: event.version + 1 };
    if (to === C.EVENT_STATUS.PUBLISHED && !event.publishedAt) Object.assign(patch, { publishedAt: new Date(), publishedBy: req.user.id });
    await event.update(patch, { transaction });
    const live = isLive(event);
    await EventVersion.create({ eventId: event.id, version: event.version, state: live ? 'published' : 'draft', snapshot: snapshot(event), editedBy: req.user.id, publishedBy: live ? req.user.id : null, note: `Status ${from} → ${to}${note ? `: ${note}` : ''}` }, { transaction });
    if (live) await event.update({ publishedVersion: event.version }, { transaction });
    await audit.record(req, { action: 'event.status_changed', objectType: 'event', objectId: event.id, objectLabel: event.slug, before: { status: from }, after: { status: to }, reason: note, transaction });
    transaction.afterCommit(() => bus.emit('event.status_changed', { event, from, to, actor: req.user }));
    return event;
  });
}

async function listVersions(event) {
  const rows = await EventVersion.findAll({ where: { eventId: event.id }, order: [['version', 'DESC']], limit: 100, include: [] });
  const userIds = [...new Set(rows.flatMap((r) => [r.editedBy, r.publishedBy]).filter(Boolean))];
  const users = userIds.length ? await models.User.findAll({ where: { id: userIds }, attributes: ['id', 'fullName'] }) : [];
  const name = Object.fromEntries(users.map((u) => [u.id, u.fullName]));
  return rows.map((r) => ({ version: r.version, state: r.state, note: r.note, editedBy: name[r.editedBy] || null, publishedBy: name[r.publishedBy] || null, createdAt: r.createdAt }));
}

// ── Public catalog (mobile Home / event details) ────────────
function seatsLevel(left, capacity) {
  if (capacity === null || capacity === undefined) return 'high';
  if (left <= 0) return 'sold_out';
  const ratio = left / capacity;
  return ratio > 0.5 ? 'high' : ratio > 0.2 ? 'medium' : 'low';
}

async function enrichPublic(events, lang) {
  const ids = events.map((e) => e.id);
  const [regs, prices] = await Promise.all([
    ids.length ? Registration.findAll({ attributes: ['eventId', [fn('COUNT', sqlCol('id')), 'n']], where: { eventId: ids, status: 'completed' }, group: ['eventId'], raw: true }) : [],
    ids.length ? PassType.findAll({ attributes: ['eventId', [fn('MIN', sqlCol('price_minor')), 'min']], where: { eventId: ids, status: C.PASS_STATUS.ON_SALE, allocated: false, applicationRequired: false }, group: ['eventId'], raw: true }) : [],
  ]);
  const regBy = Object.fromEntries(regs.map((r) => [r.eventId, Number(r.n)]));
  const priceBy = Object.fromEntries(prices.map((r) => [r.eventId, r.min === null ? null : Number(r.min)]));

  return events.map((e) => {
    const loc = (v) => pick(v, lang, e.defaultLanguage).text;
    const taken = regBy[e.id] || 0;
    const left = e.registrationCapacity === null ? null : Math.max(e.registrationCapacity - taken, 0);
    return {
      id: e.id,
      slug: e.slug,
      name: loc(e.name),
      shortDescription: loc(e.shortDescription),
      type: e.type,
      status: e.status,
      registrationOpen: e.status === C.EVENT_STATUS.OPEN,
      startsAt: e.startsAt,
      endsAt: e.endsAt,
      timezone: e.timezone,
      city: e.city,
      country: e.country,
      venue: e.venueSummary,
      coverImageUrl: e.coverImageUrl,
      logoUrl: e.logoUrl,
      organizer: e.organization ? e.organization.name : undefined,
      currency: e.currency,
      fromPriceMinor: priceBy[e.id] ?? null,
      seats: { left, capacity: e.registrationCapacity, level: seatsLevel(left, e.registrationCapacity) },
      languages: languagesOf(e.name),
    };
  });
}

const PUBLIC_STATUSES = [C.EVENT_STATUS.PUBLISHED, C.EVENT_STATUS.OPEN, C.EVENT_STATUS.CLOSED];

async function listPublic(query, { limit, offset }) {
  const lang = query.lang || 'en';
  const and = [{ hiddenByPlatform: false }, { status: { [Op.in]: PUBLIC_STATUSES } }];
  if (query.city) and.push({ city: { [Op.iLike]: query.city } });
  if (query.q) and.push({ [Op.or]: [sequelize.where(sequelize.cast(sequelize.col('Event.name'), 'text'), { [Op.iLike]: `%${query.q}%` }), { city: { [Op.iLike]: `%${query.q}%` } }, { venueSummary: { [Op.iLike]: `%${query.q}%` } }] });

  let order = [['startsAt', 'ASC']];
  const now = new Date();
  if (query.section === 'this_month' || query.month) {
    const [y, m] = query.month ? query.month.split('-').map(Number) : [now.getUTCFullYear(), now.getUTCMonth() + 1];
    and.push({ startsAt: { [Op.lt]: new Date(Date.UTC(y, m, 1)) }, endsAt: { [Op.gte]: new Date(Date.UTC(y, m - 1, 1)) } });
  } else {
    and.push({ endsAt: { [Op.gte]: now } }); // upcoming & ongoing only
  }
  // "Recommended for you": most-registered upcoming events first (a personalised ranker can replace this later).
  if (query.section === 'recommended') order = [[sequelize.literal('(SELECT COUNT(*) FROM registrations r WHERE r.event_id = "Event"."id" AND r.status = \'completed\')'), 'DESC'], ['startsAt', 'ASC']];

  const { rows, count } = await Event.findAndCountAll({ where: { [Op.and]: and }, order, limit, offset, include: [{ model: Organization, as: 'organization', attributes: ['name'] }] });
  return { count, rows: await enrichPublic(rows, lang) };
}

async function publicDetail(event, lang) {
  const full = await Event.findByPk(event.id, { include: [{ model: Organization, as: 'organization', attributes: ['name', 'nameAr'] }] });
  const [base] = await enrichPublic([full], lang);
  const loc = (v) => pick(v, lang, full.defaultLanguage).text;
  const goals = (full.goals && (full.goals[lang] && full.goals[lang].length ? full.goals[lang] : full.goals[full.defaultLanguage] || full.goals.en || full.goals.ar)) || [];
  const tracks = await Track.findAll({ where: { eventId: full.id }, order: [['sortOrder', 'ASC']] });
  const venues = await Venue.findAll({ where: { eventId: full.id, status: C.CONTENT_STATUS.PUBLISHED }, order: [['sortOrder', 'ASC']] });
  return {
    ...base,
    description: loc(full.description),
    goals,
    organizer: lang === 'ar' && full.organization.nameAr ? full.organization.nameAr : full.organization.name,
    legal: Object.fromEntries(Object.entries(full.legalNotices || {}).map(([k, v]) => [k, pick(v, lang, full.defaultLanguage).text])),
    tracks: tracks.map((t) => ({ id: t.id, name: loc(t.name), color: t.color })),
    venues: venues.map((v) => ({ id: v.id, name: loc(v.name), city: v.city, address: loc(v.address), mapUrl: v.mapUrl, latitude: v.latitude, longitude: v.longitude })),
    brand: full.brand,
  };
}

module.exports = {
  LOCKED_WHEN_LIVE,
  snapshot,
  isLive,
  listForUser,
  serializeAdmin,
  createEvent,
  provision,
  updateEvent,
  readiness,
  changeStatus,
  listVersions,
  listPublic,
  publicDetail,
  enrichPublic,
  seatsLevel,
};

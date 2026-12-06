'use strict';

/**
 * GET /v1/home — the whole Home screen in one call (mobile M-05, M-05b «لم تحجز أي فعالية بعد»; works signed-out).
 *
 *   user          who is signed in (+ unread notifications for the bell) — null for a guest
 *   trending      «الفعاليات الشائعة هذا الشهر»
 *   upcoming      «فعالياتك القادمة»: my next event and my unpaid reservations — null for a guest
 *   recommended   «مقترحة لك», each with the reason it is shown
 *   interests     «استكشف حسب اهتمامك»
 *   communities   «مجتمعات تناسبك»
 *   volunteering  «فرص تطوع»
 *
 * Every section is independent: when one fails it is logged and returned empty, the screen still loads.
 */
const { Op, QueryTypes } = require('sequelize');
const { sequelize, models } = require('../../database');
const C = require('../../shared/constants');
const logger = require('../../shared/logger');
const { pick } = require('../../shared/i18n');
const { ACCESS_TICKET_STATUSES } = require('../../shared/middleware/eventAccess');
const catalog = require('./catalog.service');

const { Event, Ticket, Order, OrderItem, PassType, EventInterest, Interest, UserInterest } = models;

const DAY_MS = 86_400_000;
const TRENDING_WINDOW_DAYS = 30;
const TRENDING_LIMIT = 5;
const RECOMMENDED_LIMIT = 10;
const COMMUNITY_LIMIT = 5;
const VOLUNTEERING_LIMIT = 3;

const REASON = { INTEREST: 'interest', SAME_JOB: 'same_job', POPULAR: 'popular' };
const REASON_LABELS = {
  interest: { ar: (name) => `يناسب اهتمامك: ${name}`, en: (name) => `Matches your interest: ${name}` },
  same_job: { ar: () => 'حضره أشخاص بوظيفتك', en: () => 'People with your job title are going' },
  popular: { ar: () => 'رائج الآن', en: () => 'Popular right now' },
};
const reasonLabel = (type, lang, name) => (REASON_LABELS[type][lang] || REASON_LABELS[type].en)(name);

const firstNameOf = (user) => user.firstName || String(user.fullName || '').trim().split(/\s+/)[0] || null;

/** Run one section; a failure costs that section only. */
async function soft(name, fallback, run) {
  try {
    return await run();
  } catch (err) {
    logger.error({ err, section: name }, 'home: section failed');
    return fallback;
  }
}

// ── user ────────────────────────────────────────────────────
async function userBlock(user, lang) {
  const unread = await soft('user.unreadNotifications', 0, async () => (await require('../notifications/inbox.service').inbox(user, { pageSize: 1 }, lang)).unreadCount);
  return { firstName: firstNameOf(user), fullName: user.fullName, jobTitle: user.headline || null, avatarUrl: user.avatarUrl || null, unreadNotifications: unread };
}

// ── trending ────────────────────────────────────────────────
/** Visible events running now or starting within the next 30 days, most tickets sold first. */
const trending = (user, lang, now = new Date()) => catalog.section({
  where: [{ startsAt: { [Op.lte]: new Date(now.getTime() + TRENDING_WINDOW_DAYS * DAY_MS) } }],
  order: 'popular',
  limit: TRENDING_LIMIT,
  lang,
  user,
});

// ── upcoming ────────────────────────────────────────────────
const visibleEventInclude = (now) => ({ model: Event, as: 'event', required: true, where: { [Op.and]: catalog.upcomingWhere(now) } });

async function upcoming(user, lang, now = new Date()) {
  const [tickets, orders] = await Promise.all([
    Ticket.findAll({
      where: { holderUserId: user.id, status: { [Op.in]: ACCESS_TICKET_STATUSES } },
      include: [visibleEventInclude(now), { model: PassType, as: 'passType', attributes: ['id', 'name'] }],
    }),
    // «بانتظار الدفع · ادفع قبل … وإلا يُلغى الحجز»: my pay-later reservations that can still be paid
    Order.findAll({
      where: { buyerUserId: user.id, status: C.ORDER_STATUS.PENDING, paymentMode: C.PAYMENT_MODE.PAY_LATER, [Op.or]: [{ paymentDueAt: null }, { paymentDueAt: { [Op.gt]: now } }] },
      include: [visibleEventInclude(now), { model: OrderItem, as: 'items', attributes: ['quantity'] }],
      order: [['paymentDueAt', 'ASC'], ['createdAt', 'ASC']],
    }),
  ]);

  // my soonest event that has not ended (one that is running now comes first), first ticket of the order
  const mine = [...tickets].sort((a, b) => new Date(a.event.startsAt) - new Date(b.event.startsAt) || a.position - b.position || (a.id < b.id ? -1 : 1));
  const first = mine[0] || null;
  let next = null;
  if (first) {
    const [card] = await catalog.cards([first.event], { lang, user });
    next = {
      event: card,
      passName: first.passType ? pick(first.passType.name, lang, first.event.defaultLanguage).text : null,
      ticketId: first.id,
      ticketCount: mine.filter((t) => t.eventId === first.eventId).length,
      daysUntil: catalog.daysUntil(first.event, now),
      phase: catalog.phaseOf(first.event, now),
    };
  }

  const pendingCards = new Map((await catalog.cards(orders.map((o) => o.event), { lang, user })).map((c) => [c.id, c]));
  const pendingPayments = orders.map((o) => ({
    event: pendingCards.get(o.eventId) || null,
    orderId: o.id,
    number: `TX-${o.orderNumber}`,
    eventId: o.eventId,
    eventName: pick(o.event.name, lang, o.event.defaultLanguage).text,
    ticketCount: (o.items || []).reduce((n, i) => n + i.quantity, 0),
    paymentDueAt: o.paymentDueAt,
    totalMinor: o.totalMinor,
    currency: o.currency,
  }));

  return { next, pendingPayments, count: new Set([...tickets.map((t) => t.eventId), ...orders.map((o) => o.eventId)]).size };
}

// ── recommended ─────────────────────────────────────────────
/** Events I already booked or reserved — never recommended again. */
async function bookedEventIds(user) {
  const [tickets, orders] = await Promise.all([
    Ticket.findAll({ where: { holderUserId: user.id, status: { [Op.in]: [...ACCESS_TICKET_STATUSES, C.TICKET_STATUS.PENDING] } }, attributes: ['eventId'], group: ['eventId'], raw: true }),
    Order.findAll({ where: { buyerUserId: user.id, status: { [Op.in]: [C.ORDER_STATUS.PENDING, C.ORDER_STATUS.PAID] } }, attributes: ['eventId'], group: ['eventId'], raw: true }),
  ]);
  return new Set([...tickets, ...orders].map((r) => r.eventId));
}

const popularEvents = (excluded, limit) => Event.findAll({
  where: { [Op.and]: [...catalog.upcomingWhere(), ...(excluded.size ? [{ id: { [Op.notIn]: [...excluded] } }] : [])] },
  order: [[sequelize.literal(catalog.SOLD_SQL), 'DESC'], ['startsAt', 'ASC'], ['id', 'ASC']],
  limit,
});

/** eventId → my interests it is tagged with (upcoming visible events only). */
async function interestMatches(user) {
  const myIds = (await UserInterest.findAll({ where: { userId: user.id }, attributes: ['interestId'], raw: true })).map((r) => r.interestId);
  if (!myIds.length) return new Map();
  const links = await EventInterest.findAll({
    where: { interestId: { [Op.in]: myIds } },
    attributes: ['eventId'],
    include: [
      { model: Event, as: 'event', required: true, attributes: ['id', 'startsAt'], where: { [Op.and]: catalog.upcomingWhere() } },
      { model: Interest, as: 'interest', required: true, where: { active: true }, attributes: ['id', 'key', 'name', 'sortOrder'] },
    ],
  });
  const byEvent = new Map();
  for (const l of links) {
    if (!byEvent.has(l.eventId)) byEvent.set(l.eventId, { startsAt: l.event.startsAt, interests: [] });
    byEvent.get(l.eventId).interests.push(l.interest);
  }
  for (const entry of byEvent.values()) entry.interests.sort((a, b) => a.sortOrder - b.sortOrder || (a.key < b.key ? -1 : 1));
  return byEvent;
}

/** Upcoming visible events where other ticket holders have my job title (an aggregate — nobody is named). */
async function sameJobEventIds(user) {
  const job = String(user.headline || '').trim().toLowerCase();
  if (!job) return [];
  const rows = await sequelize.query(
    `SELECT t.event_id AS "eventId", COUNT(DISTINCT t.holder_user_id) AS n
       FROM tickets t
       JOIN users u ON u.id = t.holder_user_id AND u.deleted_at IS NULL
       JOIN events e ON e.id = t.event_id AND e.deleted_at IS NULL AND e.hidden_by_platform = false AND e.status IN (:statuses) AND e.ends_at >= NOW()
      WHERE t.status IN (:ticketStatuses) AND t.holder_user_id <> :userId AND LOWER(TRIM(COALESCE(u.headline, ''))) = :job
      GROUP BY t.event_id, e.starts_at
      ORDER BY n DESC, e.starts_at ASC
      LIMIT 30`,
    { replacements: { statuses: catalog.VISIBLE_STATUSES, ticketStatuses: ACCESS_TICKET_STATUSES, userId: user.id, job }, type: QueryTypes.SELECT },
  );
  return rows.map((r) => r.eventId);
}

/**
 * Up to 10 upcoming events. Signed in: events tagged with my interests (most shared interests first), then events
 * people with my job title booked, then the most booked ones — never an event I already booked. Guests: the most
 * booked events, without a reason.
 */
async function recommended(user, lang) {
  if (!user) return (await catalog.cards(await popularEvents(new Set(), RECOMMENDED_LIMIT), { lang })).map((card) => ({ ...card, reason: null }));

  const [booked, byInterest, sameJob] = await Promise.all([bookedEventIds(user), interestMatches(user), sameJobEventIds(user)]);
  const reasons = new Map();
  const interestFirst = [...byInterest.entries()].sort(([, a], [, b]) => b.interests.length - a.interests.length || new Date(a.startsAt) - new Date(b.startsAt));
  for (const [eventId, { interests }] of interestFirst) {
    if (booked.has(eventId)) continue;
    const name = pick(interests[0].name, lang, lang === 'ar' ? 'en' : 'ar').text;
    reasons.set(eventId, { type: REASON.INTEREST, label: reasonLabel(REASON.INTEREST, lang, name), interest: { id: interests[0].id, key: interests[0].key, name } });
  }
  for (const eventId of sameJob) {
    if (!booked.has(eventId) && !reasons.has(eventId)) reasons.set(eventId, { type: REASON.SAME_JOB, label: reasonLabel(REASON.SAME_JOB, lang) });
  }

  const picked = [...reasons.keys()].slice(0, RECOMMENDED_LIMIT);
  const personal = picked.length ? await Event.findAll({ where: { [Op.and]: [...catalog.upcomingWhere(), { id: { [Op.in]: picked } }] } }) : [];
  const byId = new Map(personal.map((e) => [e.id, e]));
  const events = picked.map((id) => byId.get(id)).filter(Boolean);
  if (events.length < RECOMMENDED_LIMIT) {
    const fill = await popularEvents(new Set([...booked, ...events.map((e) => e.id)]), RECOMMENDED_LIMIT - events.length);
    for (const e of fill) reasons.set(e.id, { type: REASON.POPULAR, label: reasonLabel(REASON.POPULAR, lang) });
    events.push(...fill);
  }
  return (await catalog.cards(events, { lang, user })).map((card) => ({ ...card, reason: reasons.get(card.id) }));
}

// ── interests ───────────────────────────────────────────────
/** The catalogue with `eventCount`; my own interests come first. */
async function interests(user, lang) {
  const service = require('../interests/interests.service');
  const [all, mine] = await Promise.all([service.list(lang), user ? service.idsOf(user.id) : []]);
  const own = new Set(mine);
  return all.map((i) => ({ ...i, isMine: own.has(i.id) })).sort((a, b) => Number(b.isMine) - Number(a.isMine));
}

async function home(user, lang) {
  if (user) {
    // tickets e-mailed to this address before the account existed show up at once (M-08b gifts)
    await soft('claim', 0, () => require('../commerce/ticket.service').claimForUser(user));
  }
  const emptyUpcoming = { next: null, pendingPayments: [], count: 0 };
  const [userCard, trendingCards, upcomingBlock, recommendedCards, interestCards, communities, volunteering] = await Promise.all([
    user ? userBlock(user, lang) : null,
    soft('trending', [], () => trending(user, lang)),
    user ? soft('upcoming', emptyUpcoming, () => upcoming(user, lang)) : null,
    soft('recommended', [], () => recommended(user, lang)),
    soft('interests', [], () => interests(user, lang)),
    soft('communities', [], () => require('../community/community.service').suggestedFor(user, { limit: COMMUNITY_LIMIT, lang })),
    soft('volunteering', [], () => require('../volunteering/opportunities.service').listOpen({ user, lang, limit: VOLUNTEERING_LIMIT })),
  ]);
  return { user: userCard, trending: trendingCards, upcoming: upcomingBlock, recommended: recommendedCards, interests: interestCards, communities, volunteering };
}

module.exports = { home, upcoming, recommended, trending, interests, REASON };

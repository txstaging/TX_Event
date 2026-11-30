'use strict';

/**
 * Copilot tools (AIC-004, AIC-009): read-only, identity-checked, deterministic. Ticket rights, prices and
 * capacities come ONLY from here — never from the model or from retrieved text (UAT-03).
 * Each tool returns `{ tool, facts: string[], citations: [], data }`; `data` is structured for conflict checks.
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const access = require('../commerce/access.service');
const { pick } = require('../../shared/i18n');
const { tokenize, containsTerm } = require('./safety');

const txt = (v, lang, fallback) => pick(v, lang, fallback).text || '';
const iso = (d) => (d ? new Date(d).toISOString() : null);

const citation = (event, type, rec, title, deepLink) => ({
  source_type: type,
  source_id: String(rec.id),
  version: rec.version || 1,
  event_id: event.id,
  title,
  deep_link: deepLink,
  last_verified_at: iso(rec.lastVerifiedAt || rec.publishedAt || rec.updatedAt),
});

/** SRS §9.4 shape: access status `upgrade` is exposed as `upgrade_required`. */
const rightStatus = (status) => (status === 'upgrade' ? 'upgrade_required' : status);

async function getMyTicketRights({ event, user, sessionId }) {
  const tickets = await models.Ticket.findAll({ where: { eventId: event.id, holderUserId: user.id }, include: [{ model: models.PassType, as: 'passType' }], order: [['createdAt', 'ASC']] });
  let rights = null;
  let session = null;
  if (sessionId) {
    session = await models.Session.findOne({ where: { id: sessionId, eventId: event.id, status: { [Op.in]: ['published', 'cancelled'] } } });
    if (session) {
      const map = await access.evaluateForUser({ eventId: event.id, userId: user.id, sessions: [session], rooms: await models.Room.findAll({ where: { eventId: event.id } }) });
      const r = map.get(session.id);
      rights = { session_id: session.id, status: rightStatus(r.status), reason_code: r.reasonCode };
    }
  }
  const data = tickets.map((t) => ({
    ticket_id: t.id,
    event_id: event.id,
    pass_type: t.passType ? t.passType.key : null,
    pass_type_id: t.passTypeId,
    status: t.status,
    rights,
  }));
  const facts = [];
  if (!tickets.length) facts.push('You do not have a ticket for this event yet.');
  for (const t of data) facts.push(`Your ${t.pass_type || 'pass'} ticket is ${t.status}.`);
  if (rights && session) facts.push(`For "${txt(session.title, 'en', 'en')}", your access status is ${rights.status}${rights.reason_code ? ` (${rights.reason_code})` : ''}.`);
  const cites = [{ source_type: 'ticket_rules', source_id: 'me', version: 1, event_id: event.id, title: 'Your ticket rights', deep_link: 'app://ticket', last_verified_at: new Date().toISOString() }];
  return { tool: 'getMyTicketRights', facts, citations: cites, data: { tickets: data, rightsFor: session && rights ? [{ title: session.title, status: rights.status }] : [] } };
}

async function getTicketCatalog({ event }) {
  const passes = await models.PassType.findAll({ where: { eventId: event.id, status: 'on_sale' }, order: [['priceMinor', 'ASC']] });
  const data = passes.map((p) => ({ pass_type: p.key, price_minor: p.priceMinor, currency: p.currency, name: p.name }));
  const facts = passes.map((p) => `${txt(p.name, 'en', 'en') || p.key} pass costs ${(p.priceMinor / 100).toFixed(2)} ${p.currency}.`);
  return { tool: 'getTicketCatalog', facts, citations: [{ source_type: 'ticket_rules', source_id: 'catalog', version: 1, event_id: event.id, title: 'Pass prices', deep_link: 'app://tickets', last_verified_at: new Date().toISOString() }], data };
}

function sessionFact(s, lang, event, room, rights) {
  const tz = event.timezone;
  const start = new Date(s.startsAt).toLocaleString('en-GB', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' });
  const parts = [`"${txt(s.title, lang, event.defaultLanguage)}" starts ${start} (${tz})`];
  if (room) parts.push(`in ${txt(room.name, lang, event.defaultLanguage)}`);
  if (s.status === 'cancelled') parts.push('- this session is cancelled');
  if (s.capacity !== null && s.capacity !== undefined) parts.push(`(capacity ${s.capacity}, ${Math.max(s.capacity - s.bookedCount, 0)} seats left)`);
  if (rights) parts.push(`- your access: ${rightStatus(rights.status)}`);
  return `${parts.join(' ')}.`;
}

async function loadRooms(eventId) {
  return new Map((await models.Room.findAll({ where: { eventId } })).map((r) => [r.id, r]));
}

async function getSession({ event, user, sessionId, language }) {
  const s = await models.Session.findOne({ where: { id: sessionId, eventId: event.id, status: { [Op.in]: ['published', 'cancelled'] } } });
  if (!s) return { tool: 'getSession', facts: [], citations: [], data: null };
  const rooms = await loadRooms(event.id);
  const rights = (await access.evaluateForUser({ eventId: event.id, userId: user.id, sessions: [s], rooms })).get(s.id);
  return {
    tool: 'getSession',
    facts: [sessionFact(s, language, event, rooms.get(s.roomId), rights)],
    citations: [citation(event, 'agenda', s, txt(s.title, language, event.defaultLanguage), `app://session/${s.id}`)],
    data: { rightsFor: [{ title: s.title, status: rights.status }], sessions: [{ id: s.id, roomId: s.roomId }] },
  };
}

async function searchAgenda({ event, user, query, language }) {
  const tokens = tokenize(query);
  if (!tokens.length) return { tool: 'searchAgenda', facts: [], citations: [], data: [] };
  const sessions = await models.Session.findAll({ where: { eventId: event.id, status: 'published' }, order: [['startsAt', 'ASC']] });
  const hits = sessions
    .map((s) => {
      const hay = `${txt(s.title, 'en')} ${txt(s.title, 'ar')} ${txt(s.description, 'en')} ${txt(s.description, 'ar')}`.toLowerCase();
      return { s, score: tokens.filter((t) => containsTerm(hay, t)).length / tokens.length };
    })
    .filter((h) => h.score >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  const rooms = await loadRooms(event.id);
  const map = await access.evaluateForUser({ eventId: event.id, userId: user.id, sessions: hits.map((h) => h.s), rooms });
  return {
    tool: 'searchAgenda',
    facts: hits.map((h) => sessionFact(h.s, language, event, rooms.get(h.s.roomId), map.get(h.s.id))),
    citations: hits.map((h) => citation(event, 'agenda', h.s, txt(h.s.title, language, event.defaultLanguage), `app://session/${h.s.id}`)),
    data: { rightsFor: hits.map((h) => ({ title: h.s.title, status: map.get(h.s.id).status })), sessionIds: hits.map((h) => h.s.id), sessions: hits.map((h) => ({ id: h.s.id, roomId: h.s.roomId })) },
  };
}

async function getVenueInfo({ event, query, language }) {
  const tokens = tokenize(query);
  const venues = await models.Venue.findAll({ where: { eventId: event.id, status: 'published' } });
  const rooms = await models.Room.findAll({ where: { eventId: event.id, venueId: { [Op.in]: venues.map((v) => v.id) } } });
  const matches = (name) => {
    const hay = `${txt(name, 'en')} ${txt(name, 'ar')}`.toLowerCase();
    return tokens.length > 0 && tokens.filter((t) => containsTerm(hay, t)).length / tokens.length >= 0.67;
  };
  const roomHits = rooms.filter((r) => matches(r.name)).slice(0, 2);
  const venueHits = roomHits.length ? [] : venues.filter((v) => matches(v.name)).slice(0, 2);
  const facts = [];
  const citations = [];
  for (const r of roomHits) {
    const v = venues.find((x) => x.id === r.venueId);
    facts.push(`${txt(r.name, language, event.defaultLanguage)} is in ${txt(v.name, language, event.defaultLanguage)}${r.floorLabel ? `, ${r.floorLabel}` : ''}.`);
    citations.push(citation(event, 'venue', v, txt(r.name, language, event.defaultLanguage), `app://venue/${v.id}?room=${r.id}`));
  }
  for (const v of venueHits) {
    facts.push(`${txt(v.name, language, event.defaultLanguage)}${v.city ? ` is in ${v.city}` : ''}.`);
    citations.push(citation(event, 'venue', v, txt(v.name, language, event.defaultLanguage), `app://venue/${v.id}`));
  }
  return { tool: 'getVenueInfo', facts, citations, data: {} };
}

async function getMyAgenda({ event, user, language }) {
  const saved = await models.SavedSession.findAll({ where: { eventId: event.id, userId: user.id } });
  const sessions = await models.Session.findAll({ where: { eventId: event.id, id: { [Op.in]: saved.map((s) => s.sessionId) }, status: 'published' }, order: [['startsAt', 'ASC']] });
  const rooms = await loadRooms(event.id);
  return {
    tool: 'getMyAgenda',
    facts: sessions.length ? sessions.map((s) => sessionFact(s, language, event, rooms.get(s.roomId))) : ['Your agenda is empty.'],
    citations: [{ source_type: 'agenda', source_id: 'my-agenda', version: 1, event_id: event.id, title: 'My agenda', deep_link: 'app://agenda/mine', last_verified_at: new Date().toISOString() }],
    data: {},
  };
}

/**
 * «أين جلستي التالية؟» (M-11k): the next session of the caller's own agenda — saved sessions and confirmed seat
 * bookings — with its time and room. The sentence is written in the question's language because it IS the answer.
 */
async function getMyNextSession({ event, user, language }) {
  const now = new Date();
  const [saved, booked] = await Promise.all([
    models.SavedSession.findAll({ where: { eventId: event.id, userId: user.id }, attributes: ['sessionId'] }),
    models.SessionBooking.findAll({ where: { eventId: event.id, userId: user.id, status: 'confirmed' }, attributes: ['sessionId'] }),
  ]);
  const ids = [...new Set([...saved, ...booked].map((r) => r.sessionId))];
  const s = ids.length ? await models.Session.findOne({ where: { eventId: event.id, id: { [Op.in]: ids }, status: 'published', startsAt: { [Op.gt]: now } }, order: [['startsAt', 'ASC']] }) : null;
  const ar = language === 'ar';
  const cite = { source_type: 'agenda', source_id: 'my-agenda', version: 1, event_id: event.id, title: ar ? 'أجندتي' : 'My agenda', deep_link: 'app://agenda/mine', last_verified_at: now.toISOString() };
  if (!s) return { tool: 'getMyNextSession', facts: [ar ? 'لا توجد جلسات قادمة في أجندتك. احفظ الجلسات من الأجندة لتظهر هنا.' : 'There is no upcoming session in your agenda. Save sessions from the agenda to see them here.'], citations: [cite], data: { sessions: [] } };
  const room = s.roomId ? await models.Room.findOne({ where: { id: s.roomId, eventId: event.id } }) : null;
  const fmt = (opts) => new Intl.DateTimeFormat(ar ? 'ar-EG-u-nu-latn' : 'en-GB', { timeZone: event.timezone, ...opts });
  const sameDay = fmt({ dateStyle: 'short' }).format(s.startsAt) === fmt({ dateStyle: 'short' }).format(now);
  const time = fmt({ hour: 'numeric', minute: '2-digit', hour12: true }).format(s.startsAt);
  const day = sameDay ? '' : fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(s.startsAt);
  const title = txt(s.title, language, event.defaultLanguage);
  const roomName = room ? txt(room.name, language, event.defaultLanguage) : '';
  const where = roomName ? `${roomName}${room.floorLabel ? (ar ? `، ${room.floorLabel}` : `, ${room.floorLabel}`) : ''}` : '';
  const fact = ar
    ? `جلستك التالية «${title}»${day ? ` يوم ${day}` : ''} الساعة ${time}${where ? ` في ${where}` : ''}.`
    : `Your next session "${title}" starts${day ? ` on ${day}` : ''} at ${time}${where ? ` in ${where}` : ''}.`;
  return {
    tool: 'getMyNextSession',
    facts: [fact],
    citations: [citation(event, 'agenda', s, title, `app://session/${s.id}`)],
    data: { sessions: [{ id: s.id, roomId: s.roomId }] },
  };
}

/** «من يحضر من مجالي؟»: people are never listed in chat — the answer points to the attendee list, which applies consent. */
async function getAttendeesHint({ event, language }) {
  const ar = language === 'ar';
  return {
    tool: 'getAttendeesHint',
    facts: [ar ? 'تجد الحضور المقترحين من مجالك واهتماماتك في «الحضور». يظهر فيها فقط من وافق على الظهور في القائمة.' : 'You will find suggested attendees from your field and interests under "Attendees". Only people who agreed to be listed appear there.'],
    citations: [{ source_type: 'agenda', source_id: 'attendees', version: 1, event_id: event.id, title: ar ? 'الحضور' : 'Attendees', deep_link: 'app://attendees', last_verified_at: new Date().toISOString() }],
    data: {},
  };
}

async function getMyMeetings({ event, user }) {
  const meetings = await models.Meeting.findAll({
    where: { eventId: event.id, status: { [Op.in]: ['requested', 'accepted'] }, [Op.or]: [{ requesterId: user.id }, { recipientId: user.id }] },
    order: [['startsAt', 'ASC']],
    limit: 5,
  });
  const facts = meetings.length
    ? meetings.map((m) => `Meeting ${m.status} on ${new Date(m.startsAt).toLocaleString('en-GB', { timeZone: event.timezone, dateStyle: 'medium', timeStyle: 'short' })}${m.locationText ? ` at ${m.locationText}` : ''}.`)
    : ['You have no upcoming meetings.'];
  return { tool: 'getMyMeetings', facts, citations: [{ source_type: 'agenda', source_id: 'my-meetings', version: 1, event_id: event.id, title: 'My meetings', deep_link: 'app://meetings', last_verified_at: new Date().toISOString() }], data: {} };
}

/** Intent routing is keyword based on purpose: deterministic, auditable, no model involved. */
const INTENTS = {
  ticket: /\b(ticket|pass|badge|access|entitle\w*|eligib\w*|upgrade|price|cost|refund|vip)\b|تذكرة|تذكرتي|تذاكر|بطاقة|سعر|ترقية|صلاحية/i,
  price: /\b(price|cost|how much|fee)\b|سعر|كم/i,
  myAgenda: /\bmy (agenda|schedule|sessions)\b|\bsaved\b|جدولي|جلساتي/i,
  meetings: /\bmeetings?\b|اجتماع|اجتماعاتي/i,
  venue: /\b(where|room|hall|venue|map|floor|location|gate|parking)\b|أين|قاعة|مكان|موقع|الطابق/i,
  agenda: /\b(session|speaker|talk|panel|keynote|workshop|agenda|schedule|when|time|starts?)\b|جلسة|متحدث|ورشة|موعد|متى/i,
  save: /\b(save|add|bookmark)\b.*\b(agenda|session)\b|احفظ|أضف/i,
  nextSession: /\b(my )?next (session|talk|workshop)\b|\bwhat('?s| is) next\b|جلستي (التالية|القادمة|الجاية)|الجلسة (التالية|القادمة) (لي|في أجندتي)/i,
  attendees: /\bwho (else )?(is|are|will be) (attending|coming|here)\b|\battendees\b|\bpeople (in|from) my (field|industry|sector)\b|من يحضر|الحضور من مجالي|من مجالي/i,
};

const detectIntents = (q) => Object.fromEntries(Object.entries(INTENTS).map(([k, re]) => [k, re.test(q)]));

/** Run every tool the question calls for. Returns the tool results in call order. */
async function runTools({ event, user, question, language, context = {} }) {
  const intents = detectIntents(question);
  const results = [];
  const sessionId = context.sessionId || null;
  if (intents.ticket || (sessionId && /\b(can i|may i|allowed|attend|enter|join)\b|هل يمكنني/i.test(question))) results.push(await getMyTicketRights({ event, user, sessionId }));
  if (intents.price) results.push(await getTicketCatalog({ event }));
  if (sessionId) results.push(await getSession({ event, user, sessionId, language }));
  if (intents.nextSession) results.push(await getMyNextSession({ event, user, language }));
  if (intents.myAgenda && !intents.nextSession) results.push(await getMyAgenda({ event, user, language }));
  if (intents.attendees) results.push(await getAttendeesHint({ event, language }));
  if (intents.meetings) results.push(await getMyMeetings({ event, user }));
  if (intents.agenda && !intents.myAgenda && !intents.nextSession) results.push(await searchAgenda({ event, user, query: question, language }));
  if (intents.venue) results.push(await getVenueInfo({ event, query: question, language }));
  return { results, intents };
}

module.exports = { runTools, detectIntents, getMyTicketRights, getTicketCatalog, getSession, searchAgenda, getVenueInfo, getMyAgenda, getMyNextSession, getAttendeesHint, getMyMeetings };

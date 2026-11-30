'use strict';

/**
 * Domain events -> notifications.
 *
 *  System messages (OP-001), fanned out to ticket holders as NotificationMessage + deliveries — operational, so they
 *  need no marketing consent:   ticket.issued · session.changed · event.updated · meeting.updated · news.published (urgent)
 *
 *  Per-user inbox items (mobile M-16a), created with `inbox.notify()` and governed by the person's switches (M-14d):
 *    order.payment_reminder ({ event, order })                       → payment_due        (always delivered)
 *    order.auto_cancelled ({ event, order })                         → order_cancelled    (always delivered)
 *    volunteer.decided ({ event, application, userId, status })      → volunteer_decision (always delivered)
 *    community.reply ({ community, post, comment, toUserId, actorId, kind }) → community_reply
 *    session.changed                                                 → organizer_change for people who saved/booked
 *                                                                      the session but have no push delivery of it
 *    user.deleted ({ userId })                                       → the person's inbox items are removed
 *
 * Every handler is wrapped by the bus: errors are logged, never thrown into the emitter.
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const { pick } = require('../../shared/i18n');
const delivery = require('./delivery.service');
const inbox = require('./inbox.service');

const T = C.NOTIFICATION_TYPE;

/** Event fields whose change matters to attendees holding tickets. */
const LIVE_EVENT_FIELDS = ['startsAt', 'endsAt', 'timezone', 'city', 'venueSummary', 'name', 'status'];

/** A localised value (or a plain string) in one language, with a fallback text when it is empty. */
const inLang = (value, lang, fallback = '') => (typeof value === 'string' ? value : pick(value, lang, lang === 'ar' ? 'en' : 'ar').text) || fallback;
/** Build `{ ar, en }` from one function of the language. */
const bilingual = (fn) => ({ ar: fn('ar'), en: fn('en') });

/** Payloads carry the event as a model or a plain object; fall back to loading it by id. */
async function eventOf(event, eventId) {
  if (event && event.id && event.name) return event;
  const id = (event && event.id) || eventId;
  return id ? models.Event.findByPk(id) : null;
}

async function sendSystem(event, { trigger, title, body, channels = ['push'], userIds = null, deepLink = null }) {
  if (userIds && userIds.length === 0) return null;
  const audience = userIds ? { userIds: [...new Set(userIds)], operational: true } : { all: true, operational: true };
  const message = await models.NotificationMessage.create({ eventId: event.id, kind: 'system', trigger, title, body, channels, audience, deepLink, status: C.MESSAGE_STATUS.SCHEDULED, scheduledAt: new Date() });
  await delivery.startSending(event, message.id);
  await delivery.processQueue({ messageId: message.id });
  return message;
}

async function onTicketIssued({ event, ticket, order }) {
  const userId = ticket.holderUserId || (order && order.buyerUserId);
  if (!userId) return;
  const deepLink = `/tickets/${ticket.id}`;
  if (await models.NotificationMessage.count({ where: { eventId: event.id, trigger: 'ticket_issued', deepLink } })) return;
  await sendSystem(event, {
    trigger: 'ticket_issued',
    title: { en: 'Your ticket is ready', ar: 'تذكرتك جاهزة' },
    body: { en: `Your ticket ${ticket.publicCode} is confirmed. Show its QR code at the gate.`, ar: `تم تأكيد تذكرتك ${ticket.publicCode}. اعرض رمز QR عند البوابة.` },
    channels: ['push', 'email'],
    userIds: [userId],
    deepLink,
  });
}

/** «تغيير من المنظّم»: what changed about a session, in both languages. */
async function sessionChangeText(event, session, changeType) {
  const room = session.roomId ? await models.Room.findOne({ where: { id: session.roomId, eventId: event.id } }) : null;
  const when = (lang) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { timeZone: event.timezone || 'UTC', weekday: 'long', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(session.startsAt));
  const body = bilingual((lang) => {
    const ar = lang === 'ar';
    const name = inLang(session.title, lang, ar ? 'جلسة' : 'A session');
    const roomName = room ? inLang(room.name, lang) : '';
    if (changeType === 'cancelled') return ar ? `أُلغيت جلسة «${name}».` : `"${name}" was cancelled.`;
    if (changeType === 'moved') {
      const place = [when(lang), roomName].filter(Boolean).join(' · ');
      return ar ? `تغيّر موعد أو قاعة جلسة «${name}»: ${place}.` : `"${name}" has a new time or room: ${place}.`;
    }
    return ar ? `تم تحديث جلسة «${name}».` : `"${name}" was updated.`;
  });
  return { title: { ar: 'تغيير من المنظّم', en: 'Change from the organizer' }, body };
}

/**
 * Only people who saved or booked the session hear about its change. The system message carries the push; anyone
 * it did not reach in the app (no push token) still gets the inbox item — unless they switched organizer changes off.
 */
async function onSessionChanged({ event, session, changeType }) {
  const [saved, booked] = await Promise.all([
    models.SavedSession.findAll({ where: { eventId: event.id, sessionId: session.id }, attributes: ['userId'] }),
    models.SessionBooking.findAll({ where: { eventId: event.id, sessionId: session.id, status: { [Op.ne]: 'cancelled' } }, attributes: ['userId'] }),
  ]);
  const userIds = [...new Set([...saved, ...booked].map((r) => r.userId))];
  if (!userIds.length) return;
  const text = await sessionChangeText(event, session, changeType);
  const message = await sendSystem(event, { trigger: 'agenda_change', ...text, userIds, deepLink: `/sessions/${session.id}` });
  const reached = message
    ? new Set((await models.NotificationDelivery.findAll({ where: { messageId: message.id, status: C.DELIVERY_STATUS.DELIVERED }, attributes: ['userId'] })).map((d) => d.userId))
    : new Set();
  await inbox.notifyMany(userIds.filter((id) => !reached.has(id)), (userId) => ({
    eventId: event.id,
    type: T.ORGANIZER_CHANGE,
    ...text,
    action: { type: 'open_session', targetId: session.id },
    dedupeKey: message ? `organizer_change:${message.id}:${userId}` : null,
  }));
}

async function onEventUpdated({ event, changes }) {
  const changed = Array.isArray(changes) ? changes : Object.keys(changes || {});
  if (!changed.some((f) => LIVE_EVENT_FIELDS.includes(f))) return;
  await sendSystem(event, {
    trigger: 'event_update',
    title: { en: 'Event details updated', ar: 'تم تحديث تفاصيل الفعالية' },
    body: { en: 'The organizer changed event details. Open the app to see what is new.', ar: 'قام المنظم بتغيير تفاصيل الفعالية. افتح التطبيق لمعرفة الجديد.' },
    deepLink: `/events/${event.id}`,
  });
}

const MEETING_TEXT = {
  requested: { en: 'You have a new meeting request', ar: 'لديك طلب اجتماع جديد' },
  accepted: { en: 'Your meeting request was accepted', ar: 'تم قبول طلب الاجتماع' },
  declined: { en: 'Your meeting request was declined', ar: 'تم رفض طلب الاجتماع' },
  cancelled: { en: 'A meeting was cancelled', ar: 'تم إلغاء اجتماع' },
};

/** The counterpart of whoever acted: recipient for new requests, requester for answers. */
function meetingCounterpart(meeting, status) {
  if (status === 'requested') return meeting.recipientId;
  if (status === 'cancelled') return meeting.cancelledBy === meeting.requesterId ? meeting.recipientId : meeting.requesterId;
  return meeting.requesterId;
}

async function onMeetingUpdated({ event, meeting, status }) {
  const current = status || meeting.status;
  const text = MEETING_TEXT[current];
  if (!text) return;
  await sendSystem(event, { trigger: 'meeting_update', title: text, body: text, userIds: [meetingCounterpart(meeting, current)], deepLink: `/meetings/${meeting.id}` });
}

/** Urgent operational news is pushed to every ticket holder (§7.4). */
async function onNewsPublished({ event, item }) {
  if (!event || !item || !item.isUrgent) return;
  const hasExcerpt = item.excerpt && Object.keys(item.excerpt).length > 0;
  await sendSystem(event, { trigger: 'urgent_news', title: item.title, body: hasExcerpt ? item.excerpt : item.title, deepLink: item.deepLink || `/news/${item.id}` });
}

// ── per-user inbox items (M-16a) ─────────────────────────────────────────────────────────

const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);

/** «أكمل الدفع لحجز «…»» — a pay-later booking is about to be cancelled. One reminder per order per day at most. */
async function onPaymentReminder({ event, order }) {
  if (!order || !order.buyerUserId) return null;
  const ev = await eventOf(event, order.eventId);
  const name = (lang) => inLang(ev && ev.name, lang, lang === 'ar' ? 'فعاليتك' : 'your event');
  return inbox.notify({
    userId: order.buyerUserId,
    eventId: ev ? ev.id : order.eventId || null,
    type: T.PAYMENT_DUE,
    title: { ar: `أكمل الدفع لحجز «${name('ar')}»`, en: `Complete the payment for your "${name('en')}" booking` },
    body: { ar: 'يُلغى الحجز تلقائيًا إذا لم يكتمل الدفع قبل الفعالية بـ 48 ساعة.', en: 'The booking is cancelled automatically if the payment is not completed 48 hours before the event.' },
    action: { type: 'pay_order', targetId: order.id },
    dedupeKey: `payment_due:${order.id}:${utcDay()}`,
  });
}

async function onOrderAutoCancelled({ event, order }) {
  if (!order || !order.buyerUserId) return null;
  const ev = await eventOf(event, order.eventId);
  const name = (lang) => inLang(ev && ev.name, lang, lang === 'ar' ? 'فعاليتك' : 'your event');
  return inbox.notify({
    userId: order.buyerUserId,
    eventId: ev ? ev.id : order.eventId || null,
    type: T.ORDER_CANCELLED,
    title: { ar: `أُلغي حجزك في «${name('ar')}»`, en: `Your "${name('en')}" booking was cancelled` },
    body: { ar: 'لم يكتمل الدفع قبل الفعالية بـ 48 ساعة، فأُلغي الحجز تلقائيًا وأُعيدت المقاعد.', en: 'The payment was not completed 48 hours before the event, so the booking was cancelled automatically and the seats were released.' },
    action: { type: 'open_order', targetId: order.id },
    dedupeKey: `order_cancelled:${order.id}`,
  });
}

/** Who decided, which role, which day — read defensively: the volunteering tables belong to another module. */
async function volunteerContext(event, application) {
  const out = { organizer: null, role: null, shiftStartsAt: null };
  try {
    if (event && event.organizationId && models.Organization) out.organizer = ((await models.Organization.findByPk(event.organizationId, { attributes: ['id', 'name'] })) || {}).name || null;
    if (application.roleId && models.VolunteerRole) out.role = ((await models.VolunteerRole.findByPk(application.roleId)) || {}).name || null;
    if (application.opportunityId && models.VolunteerOpportunity) out.shiftStartsAt = ((await models.VolunteerOpportunity.findByPk(application.opportunityId)) || {}).shiftStartsAt || null;
  } catch (err) {
    // names are optional: the notification is still worth sending without them
  }
  return out;
}

/** «قبلت مؤسسة النيل للتنمية طلب تطوعك» / «دورك: الاستقبال والتسجيل · 20 مارس». Only final decisions notify. */
async function onVolunteerDecided({ event, application, userId, status }) {
  const decided = status || (application && application.status);
  const recipient = userId || (application && application.userId);
  if (!application || !recipient || !['accepted', 'rejected'].includes(decided)) return null;
  const ev = await eventOf(event, application.eventId);
  const ctx = await volunteerContext(ev, application);
  const eventName = (lang) => inLang(ev && ev.name, lang, lang === 'ar' ? 'الفعالية' : 'the event');
  const day = (lang) => (ctx.shiftStartsAt ? new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { timeZone: (ev && ev.timezone) || 'UTC', day: 'numeric', month: 'long' }).format(new Date(ctx.shiftStartsAt)) : '');
  const accepted = decided === 'accepted';
  const title = accepted
    ? bilingual((lang) => (ctx.organizer
      ? (lang === 'ar' ? `قبلت ${ctx.organizer} طلب تطوعك` : `${ctx.organizer} accepted your volunteer application`)
      : (lang === 'ar' ? `قُبل طلب تطوعك في «${eventName(lang)}»` : `Your volunteer application for "${eventName(lang)}" was accepted`)))
    : bilingual((lang) => (lang === 'ar' ? `لم يُقبل طلب تطوعك في «${eventName(lang)}»` : `Your volunteer application for "${eventName(lang)}" was not accepted`));
  const body = accepted
    ? bilingual((lang) => {
      const role = inLang(ctx.role, lang);
      if (!role) return lang === 'ar' ? `في «${eventName(lang)}». افتح الطلب لمعرفة دورك وموعد الحضور.` : `For "${eventName(lang)}". Open the application to see your role and when to report.`;
      return [lang === 'ar' ? `دورك: ${role}` : `Your role: ${role}`, day(lang)].filter(Boolean).join(' · ');
    })
    : { ar: 'شكرًا لاهتمامك. افتح الطلب لمعرفة التفاصيل.', en: 'Thank you for your interest. Open the application for details.' };
  return inbox.notify({
    userId: recipient,
    eventId: ev ? ev.id : application.eventId || null,
    type: T.VOLUNTEER_DECISION,
    title,
    body,
    action: { type: 'open_volunteer_application', targetId: application.id },
    dedupeKey: `volunteer_decision:${application.id}:${decided}`,
  });
}

/** «ردّ كريم حسن على تعليقك» / «في مجتمع «رواد الأعمال في مصر»». Never notifies the person who wrote the reply. */
async function onCommunityReply({ community, post, comment, toUserId, actorId, kind }) {
  if (!toUserId || toUserId === actorId || !post) return null;
  const actor = actorId ? await models.User.findByPk(actorId, { attributes: ['id', 'fullName', 'firstName', 'lastName'] }) : null;
  const actorName = (lang) => (actor && ([actor.firstName, actor.lastName].filter(Boolean).join(' ') || actor.fullName)) || (lang === 'ar' ? 'أحد الأعضاء' : 'A member');
  const onComment = kind ? kind === 'reply' : Boolean(comment && comment.parentId);
  const communityName = (lang) => inLang(community && community.name, lang);
  return inbox.notify({
    userId: toUserId,
    eventId: (community && community.eventId) || null,
    type: T.COMMUNITY_REPLY,
    title: bilingual((lang) => {
      if (lang === 'ar') return onComment ? `ردّ ${actorName(lang)} على تعليقك` : `علّق ${actorName(lang)} على منشورك`;
      return onComment ? `${actorName(lang)} replied to your comment` : `${actorName(lang)} commented on your post`;
    }),
    body: bilingual((lang) => {
      const name = communityName(lang);
      if (!name) return lang === 'ar' ? 'في المجتمع' : 'In the community';
      return lang === 'ar' ? `في مجتمع «${name}»` : `In the "${name}" community`;
    }),
    action: { type: 'open_post', targetId: post.id },
    dedupeKey: comment && comment.id ? `community_reply:${comment.id}:${toUserId}` : null,
  });
}

/** Account erased (M-14f): the person's inbox items go with it. */
async function onUserDeleted({ userId }) {
  if (!userId) return 0;
  return models.UserNotification.destroy({ where: { userId } });
}

function register(bus) {
  bus.on('user.deleted', onUserDeleted);
  bus.on('ticket.issued', onTicketIssued);
  bus.on('session.changed', onSessionChanged);
  bus.on('event.updated', onEventUpdated);
  bus.on('meeting.updated', onMeetingUpdated);
  bus.on('news.published', onNewsPublished);
  bus.on('order.payment_reminder', onPaymentReminder);
  bus.on('order.auto_cancelled', onOrderAutoCancelled);
  bus.on('volunteer.decided', onVolunteerDecided);
  bus.on('community.reply', onCommunityReply);
}

module.exports = { register, onTicketIssued, onSessionChanged, onEventUpdated, onMeetingUpdated, onNewsPublished, onPaymentReminder, onOrderAutoCancelled, onVolunteerDecided, onCommunityReply, onUserDeleted };

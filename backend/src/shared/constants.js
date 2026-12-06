'use strict';

/**
 * Single source of truth for enumerations and state machines (SRS §9.2).
 * Models, validators and services import from here — never re-type these strings elsewhere.
 */

const enumOf = (...values) => Object.freeze(Object.fromEntries(values.map((v) => [v.toUpperCase(), v])));
const values = (obj) => Object.values(obj);

/** Allowed transitions: { from: [to, ...] } */
const canTransition = (machine, from, to) => Boolean(machine[from] && machine[from].includes(to));

// ── Identity ────────────────────────────────────────────────
const USER_STATUS = enumOf('active', 'invited', 'disabled');

const ROLE = enumOf('owner', 'event_manager', 'finance', 'gate_staff', 'exhibitor_admin', 'speaker');
/** Extra permissions granted on top of a role (see Roles & permissions matrix, screen US-03). */
const EXTRA_PERMISSION = enumOf('supervisor', 'emergency_publishing', 'finance_access', 'content_create');
const ORG_STATUS = enumOf('active', 'disabled');

const OTP_PURPOSE = enumOf('login', 'verify_email');
const TOKEN_PURPOSE = enumOf('password_reset', 'invite');

// ── Account & app-level content (mobile M-02, M-14) ─────────
const SOCIAL_PROVIDER = enumOf('google', 'apple');
/** M-14d toggles. A key missing from `user.notificationPrefs` means "on". Read them with shared/services/notificationPrefs. */
const NOTIFICATION_PREF = enumOf('event_reminders', 'payment_reminders', 'organizer_changes', 'community_replies', 'group_messages', 'weekly_news', 'recommended_events');
/** Always on — the app shows these toggles disabled («إلزامي للحجوزات غير المدفوعة»). */
const NOTIFICATION_PREF_LOCKED = Object.freeze(['payment_reminders']);
/** Off until the user switches them on (M-14d: «أهم الأخبار أسبوعيًا»). */
const NOTIFICATION_PREF_DEFAULT_OFF = Object.freeze(['weekly_news']);
const LEGAL_KIND = enumOf('terms', 'privacy');
const SUPPORT_TICKET_KIND = enumOf('support', 'bug');
const SUPPORT_TICKET_STATUS = enumOf('open', 'closed');
const UPLOAD_PURPOSE = enumOf('avatar', 'post_image');

// ── Events / CMS ────────────────────────────────────────────
const EVENT_STATUS = enumOf('draft', 'published', 'open', 'closed', 'archived');
/** PL-006: Draft → Published → Open → Closed → Archived (plus back-steps an organizer may need). */
const EVENT_TRANSITIONS = {
  draft: ['published'],
  published: ['draft', 'open'],
  open: ['closed'],
  closed: ['open', 'archived'],
  archived: [],
};
const EVENT_TYPE = enumOf('conference', 'summit', 'exhibition', 'startup_event', 'investor_meetings', 'workshop', 'networking');

const CONTENT_STATUS = enumOf('draft', 'published'); // speakers, partners, faq, pages
const SESSION_STATUS = enumOf('draft', 'published', 'cancelled');
const BOOKING_RULE = enumOf('first_come', 'booking_required', 'invite_only');
const SPEAKER_ROLE = enumOf('speaker', 'mentor', 'investor', 'jury', 'moderator');
const SESSION_SPEAKER_ROLE = enumOf('speaker', 'moderator', 'mentor', 'jury');
const PARTNER_KIND = enumOf('sponsor', 'exhibitor', 'investor_partner');

// ── Commerce ────────────────────────────────────────────────
const PASS_STATUS = enumOf('draft', 'on_sale', 'paused', 'sold_out', 'archived');
/** TK-002: how a session/zone relates to a pass. */
const ACCESS = enumOf('included', 'booking_required', 'waitlisted', 'upgrade', 'prohibited');
const ENTITLEMENT_SUBJECT = enumOf('zone', 'session', 'session_group', 'session_type', 'track', 'benefit', 'meeting');

const ORDER_STATUS = enumOf('pending', 'paid', 'failed', 'cancelled', 'refunded', 'partially_refunded');
const PAYMENT_ATTEMPT_STATUS = enumOf('initiated', 'settled', 'failed', 'signature_invalid', 'amount_mismatch', 'duplicate');
/** Mobile M-09c: pay at checkout, or reserve now and pay until 48 h before the event (M-09e). */
const PAYMENT_MODE = enumOf('pay_now', 'pay_later');
const PAYMENT_METHOD = enumOf('card', 'wallet');
/** Why a pending order was closed: `unpaid` = pay-later deadline passed (M-15f), `buyer` = cancelled by the buyer (M-10c), `expired` = checkout reservation timed out. */
const ORDER_CANCEL_REASON = enumOf('unpaid', 'buyer', 'expired');
const COUPON_STATUS = enumOf('active', 'disabled');

/** SRS §9.2 ticket state machine. */
const TICKET_STATUS = enumOf('pending', 'active', 'checked_in', 'refunded', 'revoked', 'expired');
const TICKET_TRANSITIONS = {
  pending: ['active', 'revoked'],
  active: ['checked_in', 'refunded', 'revoked', 'expired'],
  checked_in: ['refunded', 'revoked'],
  refunded: [],
  revoked: [],
  expired: [],
};
/** Reason codes for status changes on tickets (TK-007). */
const TICKET_REASON = enumOf('payment_settled', 'checked_in', 'refund_approved', 'fraud', 'duplicate_issue', 'holder_correction', 'admin_revoke', 'reissued', 'expired', 'other', 'buyer_cancelled');

const REFUND_STATUS = enumOf('awaiting_approval', 'gateway_pending', 'refunded', 'rejected', 'failed');
const REFUND_STEP = enumOf('owner_approval', 'gateway', 'done');

const REGISTRATION_STATUS = enumOf('started', 'completed', 'cancelled');
const FORM_STATUS = enumOf('draft', 'published', 'archived');
const FIELD_TYPE = enumOf('short_text', 'long_text', 'email', 'phone', 'single_choice', 'multi_choice', 'interests', 'number', 'date', 'country', 'url');
/** `attendee_list` = «أظهرني في قائمة الحضور» (mobile M-09c / M-14c): name, photo, job title and company are listed for the event's attendees. */
const CONSENT_PURPOSE = enumOf('marketing', 'networking', 'ai_matchmaking', 'lead_sharing', 'attendee_list');

// ── Check-in ────────────────────────────────────────────────
/** CK-002 decision codes. */
const SCAN_DECISION = enumOf(
  'valid_entry',
  'duplicate',
  'revoked',
  'refunded',
  'wrong_event',
  'wrong_zone',
  'quota_reached',
  'unknown_ticket',
  'expired',
  'not_active',
);
/** DEC-CK-01: only these denials may be overridden by a supervisor. */
const OVERRIDABLE_DECISIONS = Object.freeze(['wrong_zone', 'quota_reached', 'duplicate']);
const SCAN_SOURCE = enumOf('online', 'offline_synced');
const OFFLINE_SCAN_STATE = enumOf('queued_local', 'received', 'admitted', 'conflict', 'denied');
const CONFLICT_TYPE = enumOf('double_admission', 'revoked_offline', 'refunded_offline');
const CONFLICT_STATUS = enumOf('open', 'resolved', 'dismissed');
const DEVICE_STATUS = enumOf('unassigned', 'active', 'offline', 'revoked');

// ── Networking ──────────────────────────────────────────────
const MEETING_STATUS = enumOf('requested', 'accepted', 'declined', 'cancelled', 'completed', 'no_show');
const MEETING_TRANSITIONS = {
  requested: ['accepted', 'declined', 'cancelled'],
  accepted: ['cancelled', 'completed', 'no_show'],
  declined: [],
  cancelled: [],
  completed: [],
  no_show: [],
};
const PROFILE_VISIBILITY = enumOf('visible', 'hidden');
const RECOMMENDATION_STATUS = enumOf('shown', 'dismissed', 'requested', 'blocked');
const REASON_CATEGORY = enumOf('complementary_goals', 'role_complementarity', 'shared_interest', 'same_sector', 'stage_geo', 'language');

// ── Volunteering (mobile M-17a…e) ───────────────────────────
const VOLUNTEER_OPPORTUNITY_STATUS = enumOf('draft', 'open', 'closed');
const VOLUNTEER_OPPORTUNITY_TRANSITIONS = {
  draft: ['open'],
  open: ['closed'],
  closed: ['open'],
};
/** submitted → under_review → accepted | rejected; the applicant may cancel until rejected (after acceptance it frees the spot). */
const VOLUNTEER_APPLICATION_STATUS = enumOf('submitted', 'under_review', 'accepted', 'rejected', 'cancelled');
const VOLUNTEER_APPLICATION_TRANSITIONS = {
  submitted: ['under_review', 'accepted', 'rejected', 'cancelled'],
  under_review: ['accepted', 'rejected', 'cancelled'],
  accepted: ['cancelled'],
  rejected: [],
  cancelled: [],
};
/** Waiting for the organizer's decision. */
const VOLUNTEER_PENDING_STATUSES = Object.freeze(['submitted', 'under_review']);
const VOLUNTEER_REJECT_REASON = enumOf('role_full', 'not_a_fit', 'other');

// ── Community (mobile section 07, M-11i/j, M-12a…h) ─────────
/** `event` = the group of one event (joined by booking); `tx` = a community run by the platform team. */
const COMMUNITY_KIND = enumOf('event', 'tx');
const COMMUNITY_STATUS = enumOf('draft', 'active', 'archived');
const COMMUNITY_MEMBER_ROLE = enumOf('member', 'volunteer');
const COMMUNITY_POST_TYPE = enumOf('post', 'question', 'job', 'tip', 'announcement');
/** What a member may choose in «منشور جديد» — `announcement` is reserved for the organizer. */
const COMMUNITY_MEMBER_POST_TYPES = Object.freeze(['post', 'question', 'job', 'tip']);
/** Posts, comments and chat messages: `hidden` = removed by moderation / account deletion, `deleted` = removed by the author. */
const COMMUNITY_CONTENT_STATUS = enumOf('visible', 'hidden', 'deleted');
const COMMUNITY_REPORT_TARGET = enumOf('post', 'comment');
const COMMUNITY_REPORT_REASON = enumOf('spam', 'abuse', 'harassment', 'misinformation', 'personal_data', 'other');
const COMMUNITY_REPORT_STATUS = enumOf('open', 'resolved');
const COMMUNITY_REPORT_ACTION = enumOf('hide', 'dismiss');

// ── News ────────────────────────────────────────────────────
const NEWS_FEED =enumOf('operational', 'event_news');
const NEWS_TYPE = enumOf('announcement', 'alert', 'agenda_update', 'speaker_spotlight', 'sponsored', 'industry');
const NEWS_STATUS = enumOf('draft', 'review', 'approved', 'scheduled', 'published', 'corrected', 'retracted');
/** SRS §9.2: draft > review > approved > scheduled/published > corrected/retracted */
const NEWS_TRANSITIONS = {
  draft: ['review'],
  review: ['draft', 'approved'],
  approved: ['scheduled', 'published', 'draft'],
  scheduled: ['published', 'approved', 'draft'],
  published: ['corrected', 'retracted'],
  corrected: ['corrected', 'retracted'],
  retracted: [],
};
const NEWS_LIVE_STATUSES = Object.freeze(['published', 'corrected']);
/** `event` = an organizer's News Hub item; `platform` = the app's News tab written by the TX editorial team (M-13a). */
const NEWS_SCOPE = enumOf('event', 'platform');

// ── AI ──────────────────────────────────────────────────────
const AI_JOB_STATUS = enumOf('queued', 'running', 'succeeded', 'failed', 'cancelled');
const AI_JOB_TRANSITIONS = {
  queued: ['running', 'cancelled'],
  running: ['succeeded', 'failed', 'cancelled'],
  succeeded: [],
  failed: ['queued'],
  cancelled: [],
};
const CONFIDENCE = enumOf('grounded', 'partial', 'unsupported');
const KNOWLEDGE_SOURCE_TYPE = enumOf('agenda', 'venue', 'ticket_rules', 'faq', 'info_pages', 'news', 'exhibitors');

// ── Notifications / reporting ───────────────────────────────
const MESSAGE_STATUS = enumOf('draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed');
const CHANNEL = enumOf('push', 'email', 'sms');
const DELIVERY_STATUS = enumOf('queued', 'delivered', 'failed', 'suppressed');
/** Attendee inbox (M-16a): what an item is about, and the chip it is filed under. */
const NOTIFICATION_TYPE = enumOf('payment_due', 'order_cancelled', 'session_reminder', 'organizer_change', 'volunteer_decision', 'community_reply', 'announcement', 'ticket_issued', 'meeting_update');
const NOTIFICATION_CATEGORY = enumOf('bookings', 'events', 'community', 'volunteering');
const EXPORT_STATUS = enumOf('queued', 'ready', 'failed', 'expired');
const AUDIT_RESULT = enumOf('success', 'denied', 'failed');

/** §13.2 analytics event names. */
const ANALYTICS = enumOf(
  'registration_started',
  'registration_completed',
  'order_paid',
  'order_refunded',
  'ticket_issued',
  'scan_accepted',
  'scan_denied',
  'session_saved',
  'meeting_requested',
  'meeting_accepted',
  'meeting_completed',
  'match_impression',
  'match_click',
  'match_hidden',
  'copilot_query',
  'copilot_success',
  'copilot_fallback',
  'news_view',
  'news_click',
  'push_delivery',
  'consent_changed',
);

module.exports = {
  enumOf,
  values,
  canTransition,
  USER_STATUS,
  ROLE,
  EXTRA_PERMISSION,
  ORG_STATUS,
  OTP_PURPOSE,
  TOKEN_PURPOSE,
  SOCIAL_PROVIDER,
  NOTIFICATION_PREF,
  NOTIFICATION_PREF_LOCKED,
  NOTIFICATION_PREF_DEFAULT_OFF,
  LEGAL_KIND,
  SUPPORT_TICKET_KIND,
  SUPPORT_TICKET_STATUS,
  UPLOAD_PURPOSE,
  EVENT_STATUS,
  EVENT_TRANSITIONS,
  EVENT_TYPE,
  CONTENT_STATUS,
  SESSION_STATUS,
  BOOKING_RULE,
  SPEAKER_ROLE,
  SESSION_SPEAKER_ROLE,
  PARTNER_KIND,
  PASS_STATUS,
  ACCESS,
  ENTITLEMENT_SUBJECT,
  ORDER_STATUS,
  PAYMENT_ATTEMPT_STATUS,
  PAYMENT_MODE,
  PAYMENT_METHOD,
  ORDER_CANCEL_REASON,
  COUPON_STATUS,
  TICKET_STATUS,
  TICKET_TRANSITIONS,
  TICKET_REASON,
  REFUND_STATUS,
  REFUND_STEP,
  REGISTRATION_STATUS,
  FORM_STATUS,
  FIELD_TYPE,
  CONSENT_PURPOSE,
  SCAN_DECISION,
  OVERRIDABLE_DECISIONS,
  SCAN_SOURCE,
  OFFLINE_SCAN_STATE,
  CONFLICT_TYPE,
  CONFLICT_STATUS,
  DEVICE_STATUS,
  MEETING_STATUS,
  MEETING_TRANSITIONS,
  PROFILE_VISIBILITY,
  RECOMMENDATION_STATUS,
  REASON_CATEGORY,
  VOLUNTEER_OPPORTUNITY_STATUS,
  VOLUNTEER_OPPORTUNITY_TRANSITIONS,
  VOLUNTEER_APPLICATION_STATUS,
  VOLUNTEER_APPLICATION_TRANSITIONS,
  VOLUNTEER_PENDING_STATUSES,
  VOLUNTEER_REJECT_REASON,
  COMMUNITY_KIND,
  COMMUNITY_STATUS,
  COMMUNITY_MEMBER_ROLE,
  COMMUNITY_POST_TYPE,
  COMMUNITY_MEMBER_POST_TYPES,
  COMMUNITY_CONTENT_STATUS,
  COMMUNITY_REPORT_TARGET,
  COMMUNITY_REPORT_REASON,
  COMMUNITY_REPORT_STATUS,
  COMMUNITY_REPORT_ACTION,
  NEWS_FEED,
  NEWS_TYPE,
  NEWS_STATUS,
  NEWS_TRANSITIONS,
  NEWS_LIVE_STATUSES,
  NEWS_SCOPE,
  NOTIFICATION_TYPE,
  NOTIFICATION_CATEGORY,
  AI_JOB_STATUS,
  AI_JOB_TRANSITIONS,
  CONFIDENCE,
  KNOWLEDGE_SOURCE_TYPE,
  MESSAGE_STATUS,
  CHANNEL,
  DELIVERY_STATUS,
  EXPORT_STATUS,
  AUDIT_RESULT,
  ANALYTICS,
};

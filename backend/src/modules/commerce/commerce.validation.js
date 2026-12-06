'use strict';

/** zod schemas for the commerce module. Unknown keys are stripped, so status/eventId/userId can never be mass-assigned. */
const { z } = require('zod');
const C = require('../../shared/constants');
const { i18nString, i18nStringOptional } = require('../../shared/i18n');

const uuid = z.string().uuid();
const oneOf = (obj) => z.enum(Object.values(obj));
const paging = { page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(200).optional() };
const date = z.coerce.date();
const keyPattern = /^[a-z][a-z0-9_]{0,59}$/;

// ── Pass types ──────────────────────────────────────────────
const passFields = {
  key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Lower-case letters, digits and _'),
  name: i18nString(120),
  description: i18nStringOptional(1000).default({}),
  priceMinor: z.number().int().min(0).max(100_000_000).default(0),
  currency: z.string().length(3).toUpperCase().default('EGP'),
  quota: z.number().int().min(0).nullable().optional(),
  status: oneOf(C.PASS_STATUS).default('draft'),
  applicationRequired: z.boolean().default(false),
  allocated: z.boolean().default(false),
  days: z.array(z.number().int().min(1).max(30)).min(1).max(30).default([1]),
  benefits: z.array(i18nString(200)).max(20).default([]),
  upgradeMessage: i18nStringOptional(300).default({}),
  meetingEligible: z.boolean().default(false),
  allowReentry: z.boolean().default(false),
  popular: z.boolean().default(false),
  maxPerOrder: z.number().int().min(1).max(100).default(10),
  gate: z.string().trim().min(1).max(20).nullable().optional(),
  saleStartsAt: date.nullable().optional(),
  saleEndsAt: date.nullable().optional(),
  sortOrder: z.number().int().min(0).max(10000).default(0),
};
const saleWindow = (v) => !v.saleStartsAt || !v.saleEndsAt || v.saleStartsAt < v.saleEndsAt;
const saleWindowIssue = { message: 'saleEndsAt must be after saleStartsAt', path: ['saleEndsAt'] };

const createPass = z.object(passFields).refine(saleWindow, saleWindowIssue);
// quota changes need the supervisor permission, so they are not part of a general edit
const updatePass = z.object(passFields).omit({ quota: true }).partial().extend({ note: z.string().max(300).optional() }).refine(saleWindow, saleWindowIssue);
const setQuota = z.object({ quota: z.number().int().min(0).nullable(), note: z.string().max(300).optional() });

const ID_SUBJECTS = ['zone', 'session', 'session_type', 'track'];
const entitlementRule = z.object({
  subjectType: oneOf(C.ENTITLEMENT_SUBJECT),
  subjectId: uuid.nullable().optional(),
  subjectKey: z.string().min(1).max(60).nullable().optional(),
  access: oneOf(C.ACCESS),
  quota: z.number().int().min(0).nullable().optional(),
  note: i18nStringOptional(300).optional(),
}).refine((r) => (ID_SUBJECTS.includes(r.subjectType) ? Boolean(r.subjectId) : Boolean(r.subjectKey)), { message: 'subjectId (zone/session/session_type/track) or subjectKey (group/benefit/meeting) is required' });
const replaceEntitlements = z.object({
  rules: z.array(entitlementRule).max(500).refine((rules) => new Set(rules.map((r) => `${r.subjectType}:${r.subjectId || r.subjectKey}`)).size === rules.length, { message: 'Duplicate subject in rules' }),
  note: z.string().max(300).optional(),
});
const listPasses = z.object({ status: oneOf(C.PASS_STATUS).optional(), q: z.string().max(100).optional() });

// ── Forms ───────────────────────────────────────────────────
const fieldRules = z.object({
  minLength: z.number().int().min(0).optional(), maxLength: z.number().int().min(1).max(10000).optional(),
  pattern: z.string().max(200).refine((p) => { try { return Boolean(new RegExp(p)); } catch (e) { return false; } }, 'Invalid pattern').optional(),
  min: z.number().optional(), max: z.number().optional(),
}).default({});
const formField = z.object({
  section: z.string().min(1).max(60).default('about_you'),
  key: z.string().regex(keyPattern, 'Lower-case letters, digits and _'),
  type: oneOf(C.FIELD_TYPE),
  label: i18nString(200),
  helpText: i18nStringOptional(300).default({}),
  required: z.boolean().default(false),
  rules: fieldRules,
  options: z.array(z.object({ value: z.string().min(1).max(80), label: i18nString(120) })).max(100).default([]),
  dataPurpose: z.string().max(60).nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
}).refine((f) => !['single_choice', 'multi_choice'].includes(f.type) || f.options.length > 0, { message: 'Choice fields need options', path: ['options'] });
const formConsent = z.object({
  purpose: oneOf(C.CONSENT_PURPOSE), text: i18nString(500), purposeText: i18nStringOptional(500).default({}),
  required: z.boolean().default(false), sortOrder: z.number().int().min(0).optional(),
});
const uniqueBy = (pick) => (list) => new Set(list.map(pick)).size === list.length;
const formBody = {
  name: z.string().trim().min(1).max(160),
  passTypeIds: z.array(uuid).max(50),
  fields: z.array(formField).max(100).refine(uniqueBy((f) => f.key), { message: 'Field keys must be unique' }),
  consents: z.array(formConsent).max(10).refine(uniqueBy((c) => c.purpose), { message: 'One consent per purpose' }),
};
const createForm = z.object({ ...formBody, passTypeIds: formBody.passTypeIds.default([]), fields: formBody.fields.default([]), consents: formBody.consents.default([]) });
const updateForm = z.object(formBody).partial();
const listForms = z.object({ status: oneOf(C.FORM_STATUS).optional(), q: z.string().max(100).optional() });
const publicForm = z.object({ passTypeId: uuid.optional(), lang: z.string().max(5).optional() });

// ── Registration & consents ─────────────────────────────────
const consentFlags = z.object(Object.fromEntries(Object.values(C.CONSENT_PURPOSE).map((p) => [p, z.boolean().optional()])));
const register = z.object({ passTypeId: uuid.optional(), formId: uuid.optional(), answers: z.record(z.any()).default({}), consents: consentFlags.default({}) });
const consentsQuery = z.object({ eventId: uuid });
const putConsents = z.object({ consents: consentFlags.refine((c) => Object.keys(c).length > 0, { message: 'Provide at least one consent' }), source: z.enum(['mobile_app', 'web']).default('mobile_app') });

// ── Orders & payments ───────────────────────────────────────
/** Mobile M-09b sends one holder per ticket; `isSelf` = «هذه التذكرة لي» (the buyer). Old clients may omit holders (= buyer). */
const holder = z.object({ name: z.string().trim().max(160).optional(), email: z.string().trim().toLowerCase().email().max(255).optional(), isSelf: z.boolean().optional() });
const couponCode = z.string().trim().min(1).max(40);
const createOrder = z.object({
  items: z.array(z.object({ passTypeId: uuid, quantity: z.number().int().min(1).max(100), holders: z.array(holder).max(100).optional() })).min(1).max(10),
  couponCode: couponCode.optional(),
  /** M-09c «أظهرني في قائمة الحضور» — recorded as the buyer's `attendee_list` consent for the event. Omit = unchanged. */
  showInAttendeeList: z.boolean().optional(),
  paymentMode: oneOf(C.PAYMENT_MODE).default('pay_now'),
  companyName: z.string().trim().max(160).optional(),
  billing: z.object({ name: z.string().max(160).optional(), email: z.string().email().optional(), address: z.string().max(300).optional(), country: z.string().max(2).optional(), taxId: z.string().max(40).optional() }).optional(),
}).superRefine((b, ctx) => b.items.forEach((it, i) => {
  if (!it.holders) return;
  if (it.holders.length > it.quantity) ctx.addIssue({ code: 'custom', path: ['items', i, 'holders'], message: 'More holders than tickets' });
  // M-09b: a ticket for someone else needs that person's e-mail — never silently hand it to the buyer
  it.holders.forEach((h, j) => { if (!h.isSelf && !h.email) ctx.addIssue({ code: 'custom', path: ['items', i, 'holders', j, 'email'], message: 'Holder e-mail is required for a ticket that is not yours' }); });
}));
const quote = z.object({ items: z.array(z.object({ passTypeId: uuid, quantity: z.number().int().min(1).max(100) })).min(1).max(10), couponCode: couponCode.optional() });
const pay = z.object({ method: oneOf(C.PAYMENT_METHOD).optional() });
const simulate = z.object({
  outcome: z.enum(['succeeded', 'failed']).default('succeeded'), amountMinor: z.number().int().min(0).optional(), providerEventId: z.string().min(1).max(160).optional(),
  method: oneOf(C.PAYMENT_METHOD).optional(), last4: z.string().regex(/^\d{4}$/, 'Four digits').optional(),
  failureCode: z.string().trim().min(1).max(60).optional(), failureMessage: z.string().trim().min(1).max(200).optional(),
});
const meOrders = z.object({ eventId: uuid.optional(), when: z.enum(['upcoming', 'past']).optional(), lang: z.string().max(5).optional() });
const refundQuote = z.object({ ticketIds: z.array(uuid).max(100).optional() });
const cancelOrder = z.object({ ticketIds: z.array(uuid).max(100).optional(), reason: z.string().trim().max(500).optional() });

// ── Coupons (admin) ─────────────────────────────────────────
const couponFields = {
  code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,40}$/, 'Letters, digits, - and _ (2-40)').transform((s) => s.toUpperCase()),
  description: z.string().trim().max(200).nullable().optional(),
  percentOff: z.number().int().min(1).max(100).nullable().optional(),
  amountOffMinor: z.number().int().min(1).max(100_000_000).nullable().optional(),
  maxRedemptions: z.number().int().min(1).nullable().optional(),
  startsAt: date.nullable().optional(),
  endsAt: date.nullable().optional(),
  status: oneOf(C.COUPON_STATUS).default('active'),
};
const createCoupon = z.object(couponFields);
const updateCoupon = z.object({ ...couponFields, status: oneOf(C.COUPON_STATUS) }).partial();
const myTickets = z.object({ eventId: uuid.optional(), sessionId: uuid.optional(), lang: z.string().max(5).optional() });

// ── Tickets & refunds ───────────────────────────────────────
const ticketAction = z.object({ reasonCode: oneOf(C.TICKET_REASON), note: z.string().max(500).optional() });
const requestRefund = z.object({ amountMinor: z.number().int().min(1).optional(), reason: z.string().trim().min(3).max(500), ticketIds: z.array(uuid).max(100).default([]) });
const rejectRefund = z.object({ note: z.string().trim().max(500).optional() });
const listRefunds = z.object({ ...paging, status: oneOf(C.REFUND_STATUS).optional(), q: z.string().max(100).optional(), from: date.optional(), to: date.optional() });

// ── Admin lists ─────────────────────────────────────────────
const listOrders = z.object({ ...paging, status: oneOf(C.ORDER_STATUS).optional(), passTypeId: uuid.optional(), from: date.optional(), to: date.optional(), q: z.string().max(100).optional() });
const listAttendees = z.object({ ...paging, q: z.string().max(100).optional(), passTypeId: uuid.optional(), ticketStatus: oneOf(C.TICKET_STATUS).optional(), consent: oneOf(C.CONSENT_PURPOSE).optional() });
const correctAttendee = z.object({
  reason: z.string().trim().min(3).max(300),
  fullName: z.string().trim().min(1).max(160).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  headline: z.string().trim().max(160).nullable().optional(),
  preferredLanguage: z.enum(['en', 'ar']).optional(),
  answers: z.record(z.any()).optional(),
}).refine((b) => Object.keys(b).some((k) => k !== 'reason'), { message: 'Nothing to correct' });
const summaryQuery = z.object({ eventId: uuid.optional() });

module.exports = {
  createPass, updatePass, setQuota, replaceEntitlements, listPasses, createForm, updateForm, listForms, publicForm, register, consentsQuery, putConsents,
  createOrder, quote, pay, simulate, meOrders, refundQuote, cancelOrder, createCoupon, updateCoupon, myTickets, ticketAction, requestRefund, rejectRefund, listRefunds, listOrders, listAttendees, correctAttendee, summaryQuery,
};

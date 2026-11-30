'use strict';

/**
 * Pass types and the entitlement matrix (TK-001, TK-002, TK-008, TK-009).
 * Every rights/price change bumps `version`, writes a ContentRevision (entityType 'pass_type') and an audit entry.
 */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const audit = require('../../shared/services/audit');
const { conflict, notFound, unprocessable, validation } = require('../../shared/errors');
const { pick, requestLanguage } = require('../../shared/i18n');
const orders = require('./order.service');

const ENTITY = 'pass_type';
const { ENTITLEMENT_SUBJECT: SUBJECT, ACCESS } = C;

/** Fields whose change is a "rights or price change" (bumps the version). */
const VERSIONED = ['priceMinor', 'currency', 'days', 'benefits', 'applicationRequired', 'allocated', 'meetingEligible', 'allowReentry', 'upgradeMessage'];
const BENEFIT_KEYS = ['meetings', 'workshop_booking'];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function findPass(eventId, id, transaction) {
  const pass = await models.PassType.findOne({ where: { id, eventId }, transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) });
  if (!pass) throw notFound('Pass type');
  return pass;
}

async function snapshotOf(pass, transaction) {
  const rules = await models.EntitlementRule.findAll({ where: { passTypeId: pass.id }, transaction });
  return { ...pass.toJSON(), entitlements: rules.map((r) => ({ subjectType: r.subjectType, subjectId: r.subjectId, subjectKey: r.subjectKey, access: r.access, quota: r.quota })) };
}

async function writeRevision(req, pass, action, note, t) {
  await models.ContentRevision.create({ eventId: pass.eventId, entityType: ENTITY, entityId: pass.id, version: pass.version, action, snapshot: await snapshotOf(pass, t), note, editedBy: req.user.id }, { transaction: t });
}

function serialize(pass, extra = {}) {
  const left = orders.seatsLeft(pass);
  return {
    id: pass.id, key: pass.key, name: pass.name, description: pass.description, priceMinor: pass.priceMinor, currency: pass.currency,
    quota: pass.quota, soldCount: pass.soldCount, reservedCount: pass.reservedCount, seatsLeft: left, status: pass.status,
    applicationRequired: pass.applicationRequired, allocated: pass.allocated, days: pass.days, benefits: pass.benefits, upgradeMessage: pass.upgradeMessage,
    meetingEligible: pass.meetingEligible, allowReentry: pass.allowReentry, popular: pass.popular, maxPerOrder: pass.maxPerOrder, gate: pass.gate,
    saleStartsAt: pass.saleStartsAt, saleEndsAt: pass.saleEndsAt, sortOrder: pass.sortOrder, version: pass.version, updatedAt: pass.updatedAt, ...extra,
  };
}

/** TK-01 list: price, sold/quota, days, zones included, benefits, status. */
async function list(eventId, { status, q }) {
  const passes = await models.PassType.findAll({ where: { eventId, ...(status ? { status } : {}) }, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']] });
  const [rules, zones] = await Promise.all([models.EntitlementRule.findAll({ where: { eventId, subjectType: SUBJECT.ZONE, access: { [Op.in]: [ACCESS.INCLUDED, ACCESS.BOOKING_REQUIRED] } } }), models.VenueZone.findAll({ where: { eventId } })]);
  const zoneName = new Map(zones.map((z) => [z.id, z.name]));
  const rows = passes
    .filter((p) => !q || Object.values(p.name || {}).some((n) => String(n).toLowerCase().includes(q.toLowerCase())) || p.key.includes(q.toLowerCase()))
    .map((p) => serialize(p, { zones: rules.filter((r) => r.passTypeId === p.id).map((r) => ({ id: r.subjectId, name: zoneName.get(r.subjectId) || null, access: r.access })) }));
  return rows;
}

async function create(req, body) {
  const eventId = req.ctx.event.id;
  if (await models.PassType.count({ where: { eventId, key: body.key } })) throw conflict(`A pass with key "${body.key}" already exists`, 'PASS_KEY_TAKEN');
  return sequelize.transaction(async (t) => {
    const pass = await models.PassType.create({ ...body, eventId, createdBy: req.user.id, updatedBy: req.user.id }, { transaction: t });
    await writeRevision(req, pass, 'created', 'Pass type created', t);
    await audit.record(req, { action: 'pass_type.created', objectType: 'pass_type', objectId: pass.id, objectLabel: pass.key, after: pass, transaction: t });
    return serialize(pass);
  });
}

const describeChange = (changed) => `Changed ${changed.join(', ')}`;

async function update(req, id, body) {
  const eventId = req.ctx.event.id;
  return sequelize.transaction(async (t) => {
    const pass = await findPass(eventId, id, t);
    if (body.key && body.key !== pass.key && (await models.PassType.count({ where: { eventId, key: body.key }, transaction: t }))) throw conflict(`A pass with key "${body.key}" already exists`, 'PASS_KEY_TAKEN');
    const { note, ...fields } = body;
    const before = pass.toJSON();
    const changedVersioned = VERSIONED.filter((k) => k in fields && !same(fields[k], before[k]));
    await pass.update({ ...fields, updatedBy: req.user.id, ...(changedVersioned.length ? { version: pass.version + 1 } : {}) }, { transaction: t });
    if (changedVersioned.length) await writeRevision(req, pass, 'updated', note || describeChange(changedVersioned), t);
    await audit.record(req, { action: 'pass_type.updated', objectType: 'pass_type', objectId: pass.id, objectLabel: pass.key, before, after: pass, reason: note, transaction: t });
    return serialize(pass);
  });
}

/** A pass with orders can only be archived (TK-001: history must stay intact). */
async function remove(req, id) {
  const eventId = req.ctx.event.id;
  await sequelize.transaction(async (t) => {
    const pass = await findPass(eventId, id, t);
    if (await models.OrderItem.count({ where: { passTypeId: pass.id }, transaction: t })) throw conflict('This pass has orders; archive it instead', 'PASS_HAS_ORDERS');
    const before = pass.toJSON();
    await writeRevision(req, pass, 'deleted', 'Pass type deleted', t);
    await models.EntitlementRule.destroy({ where: { passTypeId: pass.id }, transaction: t });
    await pass.destroy({ transaction: t });
    await audit.record(req, { action: 'pass_type.deleted', objectType: 'pass_type', objectId: pass.id, objectLabel: pass.key, before, transaction: t });
  });
}

async function history(eventId, id) {
  await findPass(eventId, id);
  const rows = await models.ContentRevision.findAll({ where: { eventId, entityType: ENTITY, entityId: id }, order: [['createdAt', 'DESC']] });
  const users = await models.User.findAll({ where: { id: { [Op.in]: rows.map((r) => r.editedBy).filter(Boolean) } }, attributes: ['id', 'fullName'] });
  const name = new Map(users.map((u) => [u.id, u.fullName]));
  return rows.map((r) => ({ id: r.id, version: r.version, action: r.action, note: r.note, editedBy: r.editedBy ? { id: r.editedBy, name: name.get(r.editedBy) || null } : null, createdAt: r.createdAt }));
}

/** TK-008: supervisor-only quota change; never below what is already sold or held. */
async function setQuota(req, id, { quota, note }) {
  return sequelize.transaction(async (t) => {
    const pass = await findPass(req.ctx.event.id, id, t);
    const floor = pass.soldCount + pass.reservedCount;
    if (quota !== null && quota < floor) throw unprocessable(`Quota cannot be below ${floor} (sold + reserved)`, 'QUOTA_BELOW_SOLD', { minimum: floor });
    const before = { quota: pass.quota };
    await pass.update({ quota, updatedBy: req.user.id }, { transaction: t });
    await audit.record(req, { action: 'pass_type.quota_changed', objectType: 'pass_type', objectId: pass.id, objectLabel: pass.key, before, after: { quota }, reason: note, transaction: t });
    return serialize(pass);
  });
}

// ── Entitlement matrix ──────────────────────────────────────
async function matrix(eventId, lang, fallback) {
  const label = (v) => pick(v, lang, fallback).text;
  const [passes, zones, groups, rules] = await Promise.all([
    models.PassType.findAll({ where: { eventId }, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']] }),
    models.VenueZone.findAll({ where: { eventId }, order: [['sortOrder', 'ASC']] }),
    models.Session.findAll({ where: { eventId, accessGroup: { [Op.ne]: null } }, attributes: ['accessGroup'], group: ['access_group'], raw: true }),
    models.EntitlementRule.findAll({ where: { eventId } }),
  ]);
  const benefitKeys = [...new Set([...BENEFIT_KEYS, ...rules.filter((r) => r.subjectType === SUBJECT.BENEFIT).map((r) => r.subjectKey)])];
  const rows = [
    ...zones.map((z) => ({ subjectType: SUBJECT.ZONE, subjectId: z.id, subjectKey: z.code, label: label(z.name) })),
    ...groups.map((g) => ({ subjectType: SUBJECT.SESSION_GROUP, subjectId: null, subjectKey: g.accessGroup, label: g.accessGroup })),
    ...benefitKeys.map((k) => ({ subjectType: SUBJECT.BENEFIT, subjectId: null, subjectKey: k, label: k })),
  ];
  const matches = (rule, row) => rule.subjectType === row.subjectType && (row.subjectId ? rule.subjectId === row.subjectId : rule.subjectKey === row.subjectKey);
  return {
    columns: passes.map((p) => ({ passTypeId: p.id, key: p.key, name: label(p.name), status: p.status })),
    rows: rows.map((row) => ({
      ...row,
      cells: Object.fromEntries(passes.map((p) => {
        const rule = rules.find((r) => r.passTypeId === p.id && matches(r, row));
        return [p.id, { access: rule ? rule.access : ACCESS.PROHIBITED, quota: rule ? rule.quota : null }];
      })),
    })),
  };
}

const RECORD_SUBJECTS = { [SUBJECT.ZONE]: 'VenueZone', [SUBJECT.SESSION]: 'Session', [SUBJECT.SESSION_TYPE]: 'SessionType', [SUBJECT.TRACK]: 'Track' };

/** Every record-subject must exist in THIS event (tenant isolation for rights). */
async function assertSubjectsBelong(eventId, rules, t) {
  const errors = [];
  for (const [type, modelName] of Object.entries(RECORD_SUBJECTS)) {
    const ids = [...new Set(rules.filter((r) => r.subjectType === type).map((r) => r.subjectId))];
    if (!ids.length) continue;
    const found = await models[modelName].count({ where: { eventId, id: { [Op.in]: ids } }, transaction: t });
    if (found !== ids.length) errors.push({ field: 'rules', code: 'invalid', message: `Unknown ${type} for this event` });
  }
  if (errors.length) throw validation(errors);
}

/** Bulk-replace one pass's entitlements atomically (TK-001/TK-002). */
async function replaceEntitlements(req, id, { rules, note }) {
  const eventId = req.ctx.event.id;
  return sequelize.transaction(async (t) => {
    const pass = await findPass(eventId, id, t);
    await assertSubjectsBelong(eventId, rules, t);
    const existing = await models.EntitlementRule.findAll({ where: { passTypeId: pass.id }, transaction: t });
    const keyOf = (r) => `${r.subjectType}:${r.subjectId || r.subjectKey}:${r.access}:${r.quota ?? ''}`;
    const had = new Set(existing.map(keyOf));
    const now = new Set(rules.map(keyOf));
    const added = [...now].filter((k) => !had.has(k)).length;
    const removed = [...had].filter((k) => !now.has(k)).length;

    await models.EntitlementRule.destroy({ where: { passTypeId: pass.id }, transaction: t });
    const created = await models.EntitlementRule.bulkCreate(rules.map((r) => ({ ...r, eventId, passTypeId: pass.id })), { transaction: t });
    await pass.update({ version: pass.version + 1, updatedBy: req.user.id }, { transaction: t });
    await writeRevision(req, pass, 'updated', note || `Entitlements updated (+${added} / -${removed})`, t);
    await audit.record(req, {
      action: 'pass_type.entitlements_changed', objectType: 'pass_type', objectId: pass.id, objectLabel: pass.key,
      before: { rules: existing.length }, after: { rules: created.length, added, removed }, reason: note, transaction: t,
    });
    return { passTypeId: pass.id, version: pass.version, entitlements: created.map((r) => ({ id: r.id, subjectType: r.subjectType, subjectId: r.subjectId, subjectKey: r.subjectKey, access: r.access, quota: r.quota, note: r.note })) };
  });
}

/** Public ticket picker (MA-08, mobile M-09a): `remaining` (null = unlimited), `maxPerOrder` and `gate` drive the quantity stepper. */
async function listPublic(req, event, user) {
  const lang = requestLanguage(req, event.defaultLanguage);
  const text = (v) => pick(v, lang, event.defaultLanguage).text;
  const passes = await models.PassType.findAll({ where: { eventId: event.id, status: { [Op.in]: [C.PASS_STATUS.ON_SALE, C.PASS_STATUS.SOLD_OUT, C.PASS_STATUS.PAUSED] } }, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']] });
  const held = user ? new Set((await models.Ticket.findAll({ where: { eventId: event.id, holderUserId: user.id, status: { [Op.in]: ['active', 'checked_in'] } }, attributes: ['passTypeId'] })).map((t) => t.passTypeId)) : new Set();
  return passes.map((p) => {
    const reason = orders.notPurchasableReason(p, event);
    const left = orders.seatsLeft(p);
    const level = left === null ? 'available' : left === 0 ? 'sold_out' : left <= Math.max(5, Math.ceil((p.quota || 0) * 0.1)) ? 'low' : 'available';
    return {
      id: p.id, key: p.key, name: text(p.name), description: text(p.description), priceMinor: p.priceMinor, currency: p.currency, free: p.priceMinor === 0,
      days: p.days, benefits: p.benefits.map(text), popular: p.popular, maxPerOrder: p.maxPerOrder, meetingEligible: p.meetingEligible,
      seatsLeft: left, remaining: left, gate: p.gate || null, availability: level, purchasable: reason === null, notPurchasableReason: reason, requiresApplication: p.applicationRequired, allocated: p.allocated,
      upgradeMessage: text(p.upgradeMessage), alreadyHeld: held.has(p.id),
    };
  });
}

module.exports = { list, create, update, remove, history, setQuota, matrix, replaceEntitlements, listPublic, findPass, serialize };

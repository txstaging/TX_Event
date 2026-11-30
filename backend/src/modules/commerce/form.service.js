'use strict';

/**
 * Registration forms (RG-004). Admin edits the working copy; attendees only ever see the PUBLISHED snapshot
 * (a ContentRevision written on publish), so "edits to a published form create a new version on publish".
 */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const audit = require('../../shared/services/audit');
const { conflict, notFound, validation } = require('../../shared/errors');
const { pick } = require('../../shared/i18n');

const ENTITY = 'registration_form';
const { FORM_STATUS } = C;

const formInclude = () => [
  { model: models.RegistrationFormField, as: 'fields' },
  { model: models.RegistrationFormConsent, as: 'consents' },
];
const bySort = (a, b) => a.sortOrder - b.sortOrder;

const plainField = (f) => ({
  section: f.section, key: f.key, type: f.type, label: f.label, helpText: f.helpText, required: f.required,
  rules: f.rules, options: f.options, dataPurpose: f.dataPurpose, sortOrder: f.sortOrder,
});
const plainConsent = (c) => ({ purpose: c.purpose, text: c.text, purposeText: c.purposeText, required: c.required, sortOrder: c.sortOrder });

const snapshotOf = (form) => ({
  name: form.name,
  passTypeIds: form.passTypeIds,
  fields: [...form.fields].sort(bySort).map(plainField),
  consents: [...form.consents].sort(bySort).map(plainConsent),
});

async function findForm(eventId, id, { transaction, lock } = {}) {
  if (lock) {
    const locked = await models.RegistrationForm.findOne({ where: { id, eventId }, transaction, lock: transaction.LOCK.UPDATE });
    if (!locked) throw notFound('Registration form');
  }
  const form = await models.RegistrationForm.findOne({ where: { id, eventId }, include: formInclude(), transaction });
  if (!form) throw notFound('Registration form');
  return form;
}

/** Key-order independent JSON so a JSONB round-trip does not look like an edit. */
const canonical = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

async function hasUnpublishedChanges(form) {
  if (form.status !== FORM_STATUS.PUBLISHED) return false;
  const rev = await models.ContentRevision.findOne({ where: { eventId: form.eventId, entityType: ENTITY, entityId: form.id, version: form.version, action: 'published' } });
  return !rev || canonical(rev.snapshot) !== canonical(JSON.parse(JSON.stringify(snapshotOf(form))));
}

const serializeAdmin = async (form) => ({
  id: form.id, name: form.name, status: form.status, version: form.version, passTypeIds: form.passTypeIds,
  publishedAt: form.publishedAt, hasUnpublishedChanges: await hasUnpublishedChanges(form),
  fields: [...form.fields].sort(bySort).map((f) => ({ id: f.id, ...plainField(f) })),
  consents: [...form.consents].sort(bySort).map((c) => ({ id: c.id, ...plainConsent(c), defaultChecked: false })),
  updatedAt: form.updatedAt, createdAt: form.createdAt,
});

/** RG-01 list row: used-by passes, field/consent counts, submissions, status, last editor. */
async function list(eventId, { status, q }) {
  const where = { eventId, ...(status ? { status } : {}), ...(q ? { name: { [Op.iLike]: `%${q}%` } } : {}) };
  const forms = await models.RegistrationForm.findAll({ where, include: formInclude(), order: [['createdAt', 'ASC']] });
  const [passes, subs, editors] = await Promise.all([
    models.PassType.findAll({ where: { eventId }, attributes: ['id', 'name', 'key'] }),
    models.Registration.findAll({ where: { eventId, status: C.REGISTRATION_STATUS.COMPLETED }, attributes: ['formId', [sequelize.fn('COUNT', sequelize.col('id')), 'n']], group: ['form_id'], raw: true }),
    models.User.findAll({ where: { id: { [Op.in]: forms.map((f) => f.updatedBy).filter(Boolean) } }, attributes: ['id', 'fullName'] }),
  ]);
  const passName = new Map(passes.map((p) => [p.id, p.name]));
  const submissions = new Map(subs.map((s) => [s.formId, Number(s.n)]));
  const editorName = new Map(editors.map((u) => [u.id, u.fullName]));
  return forms.map((f) => ({
    id: f.id, name: f.name, status: f.status, version: f.version,
    usedByPasses: f.passTypeIds.map((id) => ({ id, name: passName.get(id) || null })),
    fieldCount: f.fields.length, consentCount: f.consents.length, submissions: submissions.get(f.id) || 0,
    lastEditor: f.updatedBy ? { id: f.updatedBy, name: editorName.get(f.updatedBy) || null } : null, updatedAt: f.updatedAt,
  }));
}

async function assertPassesBelong(eventId, passTypeIds = []) {
  if (!passTypeIds.length) return;
  const n = await models.PassType.count({ where: { eventId, id: { [Op.in]: passTypeIds } } });
  if (n !== new Set(passTypeIds).size) throw validation([{ field: 'passTypeIds', code: 'invalid', message: 'Unknown pass type for this event' }]);
}

const withSort = (rows) => rows.map((r, i) => ({ ...r, sortOrder: r.sortOrder ?? i }));

async function writeChildren(form, { fields, consents }, t) {
  if (fields) {
    await models.RegistrationFormField.destroy({ where: { formId: form.id }, transaction: t });
    await models.RegistrationFormField.bulkCreate(withSort(fields).map((f) => ({ ...f, formId: form.id })), { transaction: t });
  }
  if (consents) {
    await models.RegistrationFormConsent.destroy({ where: { formId: form.id }, transaction: t });
    await models.RegistrationFormConsent.bulkCreate(withSort(consents).map((c) => ({ ...c, formId: form.id })), { transaction: t });
  }
}

async function create(req, body) {
  await assertPassesBelong(req.ctx.event.id, body.passTypeIds);
  const id = await sequelize.transaction(async (t) => {
    // version 0 = never published; the first publish becomes v1
    const form = await models.RegistrationForm.create({ eventId: req.ctx.event.id, name: body.name, passTypeIds: body.passTypeIds || [], version: 0, createdBy: req.user.id, updatedBy: req.user.id }, { transaction: t });
    await writeChildren(form, body, t);
    await audit.record(req, { action: 'registration_form.created', objectType: 'registration_form', objectId: form.id, objectLabel: form.name, after: { name: form.name }, transaction: t });
    return form.id;
  });
  return serializeAdmin(await findForm(req.ctx.event.id, id));
}

async function update(req, id, body) {
  const eventId = req.ctx.event.id;
  await assertPassesBelong(eventId, body.passTypeIds);
  await sequelize.transaction(async (t) => {
    const form = await findForm(eventId, id, { transaction: t, lock: true });
    if (form.status === FORM_STATUS.ARCHIVED) throw conflict('Archived forms cannot be edited', 'FORM_ARCHIVED');
    const before = snapshotOf(form);
    await form.update({ ...(body.name ? { name: body.name } : {}), ...(body.passTypeIds ? { passTypeIds: body.passTypeIds } : {}), updatedBy: req.user.id }, { transaction: t });
    await writeChildren(form, body, t);
    await audit.record(req, { action: 'registration_form.updated', objectType: 'registration_form', objectId: form.id, objectLabel: form.name, before, after: { ...body }, transaction: t });
  });
  return serializeAdmin(await findForm(eventId, id));
}

/** Publish = bump version + immutable snapshot (RG-02 "edits create a new version"). */
async function publish(req, id) {
  const eventId = req.ctx.event.id;
  await sequelize.transaction(async (t) => {
    const form = await findForm(eventId, id, { transaction: t, lock: true });
    if (form.status === FORM_STATUS.ARCHIVED) throw conflict('Archived forms cannot be published', 'FORM_ARCHIVED');
    if (!form.fields.length) throw validation([{ field: 'fields', code: 'required', message: 'Add at least one field before publishing' }]);
    const version = form.version + 1;
    await form.update({ status: FORM_STATUS.PUBLISHED, version, publishedAt: new Date(), updatedBy: req.user.id }, { transaction: t });
    await models.ContentRevision.create({ eventId, entityType: ENTITY, entityId: form.id, version, action: 'published', snapshot: snapshotOf(form), note: `Published v${version}`, editedBy: req.user.id }, { transaction: t });
    await audit.record(req, { action: 'registration_form.published', objectType: 'registration_form', objectId: form.id, objectLabel: form.name, after: { version }, transaction: t });
  });
  return serializeAdmin(await findForm(eventId, id));
}

async function archive(req, id) {
  const form = await findForm(req.ctx.event.id, id);
  await form.update({ status: FORM_STATUS.ARCHIVED, updatedBy: req.user.id });
  await audit.record(req, { action: 'registration_form.archived', objectType: 'registration_form', objectId: form.id, objectLabel: form.name });
  return serializeAdmin(await findForm(req.ctx.event.id, id));
}

async function remove(req, id) {
  const form = await findForm(req.ctx.event.id, id);
  if (await models.Registration.count({ where: { formId: form.id } })) throw conflict('This form has submissions; archive it instead', 'FORM_HAS_SUBMISSIONS');
  await sequelize.transaction(async (t) => {
    await models.RegistrationFormField.destroy({ where: { formId: form.id }, transaction: t });
    await models.RegistrationFormConsent.destroy({ where: { formId: form.id }, transaction: t });
    await form.destroy({ transaction: t });
    await audit.record(req, { action: 'registration_form.deleted', objectType: 'registration_form', objectId: form.id, objectLabel: form.name, transaction: t });
  });
}

// ── Attendee side ───────────────────────────────────────────
/** Published form that applies to a pass: explicit match first, then a generic (no pass list) form. */
async function applicableForm(eventId, passTypeId) {
  const published = await models.RegistrationForm.findAll({ where: { eventId, status: FORM_STATUS.PUBLISHED }, order: [['publishedAt', 'DESC']] });
  if (!published.length) return null;
  const generic = published.find((f) => f.passTypeIds.length === 0);
  if (!passTypeId) return generic || published[0];
  return published.find((f) => f.passTypeIds.includes(passTypeId)) || generic || null;
}

/** The immutable snapshot attendees fill in. */
async function publishedSnapshot(form) {
  const rev = await models.ContentRevision.findOne({ where: { eventId: form.eventId, entityType: ENTITY, entityId: form.id, version: form.version, action: 'published' } });
  return rev ? rev.snapshot : snapshotOf(await findForm(form.eventId, form.id));
}

function serializePublic(form, snapshot, { lang, fallback }) {
  const text = (v) => pick(v, lang, fallback).text;
  return {
    id: form.id, version: form.version, name: snapshot.name,
    fields: snapshot.fields.map((f) => ({
      key: f.key, section: f.section, type: f.type, label: text(f.label), helpText: text(f.helpText), required: f.required, rules: f.rules,
      options: (f.options || []).map((o) => ({ value: o.value, label: text(o.label) })), dataPurpose: f.dataPurpose,
    })),
    consents: snapshot.consents.map((c) => ({ purpose: c.purpose, text: text(c.text), purposeText: text(c.purposeText), required: c.required, defaultChecked: false })),
  };
}

async function getPublic(event, passTypeId, lang) {
  const form = await applicableForm(event.id, passTypeId);
  if (!form) throw notFound('Registration form');
  return serializePublic(form, await publishedSnapshot(form), { lang, fallback: event.defaultLanguage });
}

module.exports = { list, create, update, publish, archive, remove, findForm, serializeAdmin, applicableForm, publishedSnapshot, getPublic };

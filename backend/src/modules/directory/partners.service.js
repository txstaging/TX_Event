'use strict';

/**
 * Partners (sponsors / exhibitors / investor partners), booths and partner contacts (EV-003, EX-001, EX-002).
 */
const { Op } = require('sequelize');
const { sequelize, models } = require('../../database');
const audit = require('../../shared/services/audit');
const authService = require('../auth/auth.service');
const { conflict, forbidden, notFound, unprocessable } = require('../../shared/errors');
const { isUuid } = require('../../shared/middleware/guard');
const C = require('../../shared/constants');
const { cmsStore, likePattern } = require('./cms');

const { Partner, Booth, PartnerContact, User, RoleAssignment } = models;

const store = cmsStore({ model: Partner, entityType: 'partner', label: (p) => p.name.en || p.name.ar });

async function assertBooth(event, boothId) {
  if (boothId && !(await Booth.count({ where: { id: boothId, eventId: event.id } }))) throw unprocessable('Booth does not belong to this event', 'REFERENCE_MISMATCH');
}

async function create(req, event, data) {
  await assertBooth(event, data.boothId);
  return store.create(req, event, { kind: C.PARTNER_KIND.EXHIBITOR, ...data });
}

async function update(req, event, id, data) {
  await assertBooth(event, data.boothId);
  return store.update(req, event, id, data);
}

async function dto(rows) {
  const booths = await Booth.findAll({ where: { id: { [Op.in]: rows.map((r) => r.boothId).filter(Boolean) } } });
  const contacts = await PartnerContact.findAll({ where: { partnerId: { [Op.in]: rows.map((r) => r.id) } } });
  const boothBy = new Map(booths.map((b) => [b.id, b]));
  return rows.map((r) => ({
    ...r.toJSON(),
    booth: boothBy.has(r.boothId) ? { id: r.boothId, code: boothBy.get(r.boothId).code } : null,
    contactsCount: contacts.filter((c) => c.partnerId === r.id).length,
  }));
}

async function list(event, query, pg) {
  const where = { eventId: event.id };
  for (const f of ['kind', 'status', 'category']) if (query[f]) where[f] = query[f];
  if (query.q) where[Op.and] = [sequelize.where(sequelize.cast(sequelize.col('name'), 'text'), { [Op.iLike]: likePattern(query.q) })];
  const { rows, count } = await Partner.findAndCountAll({ where, order: [['createdAt', 'DESC']], limit: pg.limit, offset: pg.offset });
  return { data: await dto(rows), count };
}

async function detail(event, id) {
  const row = await store.find(event, id);
  const [data] = await dto([row]);
  const [contacts, revisions] = await Promise.all([PartnerContact.findAll({ where: { partnerId: id }, order: [['createdAt', 'ASC']] }), store.revisions(event, id)]);
  return { ...data, contacts, revisions: revisions.map((r) => ({ id: r.id, version: r.version, action: r.action, at: r.createdAt, editedBy: r.editedBy })) };
}

// ── booths ──────────────────────────────────────────────────
async function assertBoothCode(event, code, exceptId) {
  const where = { eventId: event.id, code };
  if (exceptId) where.id = { [Op.ne]: exceptId };
  if (await Booth.count({ where })) throw conflict(`Booth ${code} already exists`, 'BOOTH_CODE_TAKEN');
}

async function assertZone(event, zoneId) {
  if (zoneId && !(await models.VenueZone.count({ where: { id: zoneId, eventId: event.id } }))) throw unprocessable('Zone does not belong to this event', 'REFERENCE_MISMATCH');
}

const booths = {
  hooks: {
    beforeCreate: async (req, data) => {
      await assertBoothCode(req.ctx.event, data.code);
      await assertZone(req.ctx.event, data.zoneId);
      return data;
    },
    beforeUpdate: async (req, row, data) => {
      if (data.code) await assertBoothCode(req.ctx.event, data.code, row.id);
      await assertZone(req.ctx.event, data.zoneId);
      return data;
    },
    beforeDelete: async (req, row) => {
      if (await Partner.count({ where: { boothId: row.id } })) throw conflict('A partner is assigned to this booth', 'BOOTH_IN_USE');
    },
  },
};

// ── contacts (EX-001) ───────────────────────────────────────
/** Existing same-org user is reused; a stranger's account is never taken over. */
async function userForInvite(event, body, transaction) {
  const existing = await User.findOne({ where: { email: body.email }, transaction });
  if (existing) {
    if (existing.organizationId !== event.organizationId) throw conflict('This e-mail already belongs to another account', 'EMAIL_IN_USE');
    return { user: existing, isNew: false };
  }
  const user = await User.create({ email: body.email, fullName: body.name, organizationId: event.organizationId, status: C.USER_STATUS.INVITED }, { transaction });
  return { user, isNew: true };
}

async function addContact(req, event, partnerId, body) {
  const partner = await store.find(event, partnerId);
  if (await PartnerContact.count({ where: { partnerId, email: body.email } })) throw conflict('This contact already exists for the partner', 'CONTACT_EXISTS');

  return sequelize.transaction(async (transaction) => {
    let user = null;
    let devToken;
    if (body.invite) {
      const found = await userForInvite(event, body, transaction);
      user = found.user;
      await RoleAssignment.findOrCreate({
        where: { userId: user.id, organizationId: event.organizationId, eventId: event.id, role: C.ROLE.EXHIBITOR_ADMIN },
        defaults: { createdBy: req.user.id }, transaction,
      });
      if (found.isNew) devToken = await authService.sendInvite(user, { inviterName: req.user.fullName, roleLabel: 'Exhibitor admin', eventName: event.name.en || event.name.ar, transaction });
    }
    const contact = await PartnerContact.create({ eventId: event.id, partnerId, userId: user ? user.id : null, name: body.name, email: body.email, access: body.access }, { transaction });
    await audit.record(req, { action: 'partner.contact_added', objectType: 'partner', objectId: partner.id, objectLabel: partner.name.en || partner.name.ar, after: { email: body.email, access: body.access, invited: Boolean(user) }, transaction });
    return { contact, ...(devToken ? { devInviteToken: devToken } : {}) };
  });
}

async function removeContact(req, event, partnerId, contactId) {
  const partner = await store.find(event, partnerId);
  const contact = isUuid(contactId) ? await PartnerContact.findOne({ where: { id: contactId, partnerId, eventId: event.id } }) : null;
  if (!contact) throw notFound('Contact');
  await contact.destroy();
  await audit.record(req, { action: 'partner.contact_removed', objectType: 'partner', objectId: partner.id, objectLabel: partner.name.en || partner.name.ar, before: { email: contact.email } });
}

// ── partner self-service (EX-002) ───────────────────────────
/** The partner a signed-in exhibitor user belongs to on this event — and nothing else. */
async function ownPartner(req, event) {
  const contact = req.ctx.roles.includes(C.ROLE.EXHIBITOR_ADMIN) ? await PartnerContact.findOne({ where: { eventId: event.id, userId: req.user.id } }) : null;
  if (!contact) throw forbidden('You are not linked to a partner on this event', 'PARTNER_ACCESS_ONLY');
  return store.find(event, contact.partnerId);
}

async function selfProfile(event, partner) {
  const [data] = await dto([partner]);
  const contacts = await PartnerContact.findAll({ where: { partnerId: partner.id }, attributes: ['id', 'name', 'email', 'access'] });
  return { ...data, contacts };
}

module.exports = { store, create, update, list, detail, booths, addContact, removeContact, ownPartner, selfProfile };

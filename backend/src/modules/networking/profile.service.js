'use strict';

/** Networking profile + availability (NW-002, AIM-002, AIM-011). */
const { models, sequelize } = require('../../database');
const bus = require('../../shared/bus');
const { unprocessable } = require('../../shared/errors');

const FIELDS = ['displayName', 'company', 'jobTitle', 'networkingRole', 'sectors', 'goals', 'interests', 'stage', 'geography', 'languages', 'bio'];
const SIGNALS = ['networkingRole', 'sectors', 'goals', 'interests', 'stage', 'geography', 'languages'];

const filled = (v) => (Array.isArray(v) ? v.length > 0 : Boolean(v));

/** completeness 0-100 and `sparse` = too few matching signals to rank on (UAT-18). */
function completeness(p) {
  const done = FIELDS.filter((f) => filled(p[f])).length;
  const signals = SIGNALS.filter((f) => filled(p[f])).length;
  return { completeness: Math.round((done / FIELDS.length) * 100), sparse: signals < 3 };
}

async function serialize(event, user, profile) {
  const slots = await models.AvailabilitySlot.findAll({ where: { eventId: event.id, userId: user.id }, order: [['startsAt', 'ASC']] });
  const p = profile
    ? profile.get({ plain: true })
    : { displayName: user.fullName, sectors: [], goals: [], interests: [], languages: [], visibility: 'visible', sharedContact: {} };
  return {
    eventId: event.id,
    exists: Boolean(profile),
    displayName: p.displayName || user.fullName,
    company: p.company || null,
    jobTitle: p.jobTitle || null,
    networkingRole: p.networkingRole || null,
    sectors: p.sectors,
    goals: p.goals,
    interests: p.interests,
    stage: p.stage || null,
    geography: p.geography || null,
    languages: p.languages,
    bio: p.bio || null,
    photoUrl: p.photoUrl || user.avatarUrl || null,
    visibility: p.visibility,
    sharedContact: { email: Boolean(p.sharedContact && p.sharedContact.email), phone: Boolean(p.sharedContact && p.sharedContact.phone) },
    availability: slots.map((s) => ({ id: s.id, startsAt: s.startsAt, endsAt: s.endsAt })),
    ...completeness(p),
  };
}

async function getProfile(event, user) {
  const profile = await models.ProfessionalProfile.findOne({ where: { eventId: event.id, userId: user.id } });
  return serialize(event, user, profile);
}

async function saveProfile(event, user, input) {
  const existing = await models.ProfessionalProfile.findOne({ where: { eventId: event.id, userId: user.id } });
  const patch = { ...input };
  if (patch.sharedContact) patch.sharedContact = { ...(existing ? existing.sharedContact : {}), ...patch.sharedContact };
  const profile = existing
    ? await existing.update(patch)
    : await models.ProfessionalProfile.create({ displayName: user.fullName, ...patch, eventId: event.id, userId: user.id });
  bus.emit('profile.changed', { event, userId: user.id, created: !existing });
  return serialize(event, user, profile);
}

/** Replace the user's slots; every slot must lie inside the event (NW-002). */
async function replaceAvailability(event, user, slots) {
  const bad = slots.filter((s) => !(s.endsAt > s.startsAt) || s.startsAt < event.startsAt || s.endsAt > event.endsAt);
  if (bad.length) throw unprocessable('Availability slots must end after they start and lie inside the event', 'SLOT_OUTSIDE_EVENT');
  await sequelize.transaction(async (transaction) => {
    await models.AvailabilitySlot.destroy({ where: { eventId: event.id, userId: user.id }, transaction });
    await models.AvailabilitySlot.bulkCreate(slots.map((s) => ({ eventId: event.id, userId: user.id, startsAt: s.startsAt, endsAt: s.endsAt })), { transaction });
  });
  bus.emit('profile.changed', { event, userId: user.id });
  return getProfile(event, user);
}

module.exports = { getProfile, saveProfile, replaceAvailability, completeness };

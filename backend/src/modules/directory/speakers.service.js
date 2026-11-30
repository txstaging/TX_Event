'use strict';

/**
 * Speakers & mentors admin (EV-002, EV-006): CRUD with versioning, publish guard rails, list columns of SP-01.
 */
const { Op } = require('sequelize');
const { sequelize, models } = require('../../database');
const bus = require('../../shared/bus');
const { conflict } = require('../../shared/errors');
const { LOCALES } = require('../../shared/i18n');
const C = require('../../shared/constants');
const { cmsStore, contentLanguages, likePattern } = require('./cms');

const { Speaker, SessionSpeaker, Session, User } = models;

/** Sessions a speaker is attached to (title + status), optionally only some statuses. */
async function sessionsOf(speakerId, statuses, transaction) {
  const links = await SessionSpeaker.findAll({ where: { speakerId }, transaction });
  if (!links.length) return [];
  const where = { id: { [Op.in]: links.map((l) => l.sessionId) } };
  if (statuses) where.status = { [Op.in]: statuses };
  const sessions = await Session.findAll({ where, order: [['startsAt', 'ASC']], transaction });
  const role = new Map(links.map((l) => [l.sessionId, l.role]));
  return sessions.map((s) => ({ id: s.id, title: s.title, status: s.status, startsAt: s.startsAt, role: role.get(s.id) }));
}

const store = cmsStore({
  model: Speaker,
  entityType: 'speaker',
  label: (s) => s.fullName.en || s.fullName.ar,
  hooks: {
    // EV-002: a speaker cannot vanish from sessions silently
    beforeDelete: async (event, row, transaction) => {
      const sessions = await sessionsOf(row.id, null, transaction);
      if (sessions.length) throw conflict(`This speaker is attached to ${sessions.length} session(s) — remove them from the sessions first`, 'SPEAKER_HAS_SESSIONS', { sessions: sessions.map(({ id, title, status }) => ({ id, title, status })) });
    },
    beforeUnpublish: async (event, row, transaction) => {
      const live = await sessionsOf(row.id, [C.SESSION_STATUS.PUBLISHED], transaction);
      if (live.length) throw conflict('This speaker appears in published sessions', 'SPEAKER_IN_PUBLISHED_SESSIONS', { sessions: live.map(({ id, title, status }) => ({ id, title, status })) });
    },
    announce: (event, row, action) => bus.emit('speaker.changed', { event, speaker: row, action }),
  },
});

async function editors(rows) {
  const ids = [...new Set(rows.map((r) => r.updatedBy).filter(Boolean))];
  const users = ids.length ? await User.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', 'fullName'] }) : [];
  return new Map(users.map((u) => [u.id, { id: u.id, name: u.fullName }]));
}

function listDto(row, counts, editorBy) {
  const languages = contentLanguages(row.fullName, row.bio);
  return {
    ...row.toJSON(),
    sessionsCount: counts.get(row.id) || 0,
    languages,
    missingLanguages: LOCALES.filter((l) => !languages.includes(l)),
    editedBy: editorBy.get(row.updatedBy) || null,
    lastEditedAt: row.updatedAt,
  };
}

async function list(event, query, pg) {
  const where = { eventId: event.id };
  if (query.role) where.role = query.role;
  if (query.status) where.status = query.status;
  if (query.q) {
    const like = { [Op.iLike]: likePattern(query.q) };
    where[Op.and] = [{ [Op.or]: [
      sequelize.where(sequelize.cast(sequelize.col('full_name'), 'text'), like),
      sequelize.where(sequelize.cast(sequelize.col('title'), 'text'), like),
      { company: like }, { email: like },
    ] }];
  }
  const rows = await Speaker.findAll({ where, order: [['createdAt', 'DESC']] });
  const [links, editorBy] = await Promise.all([
    SessionSpeaker.findAll({ where: { speakerId: { [Op.in]: rows.map((r) => r.id) } }, attributes: ['speakerId'] }),
    editors(rows),
  ]);
  const counts = new Map();
  for (const l of links) counts.set(l.speakerId, (counts.get(l.speakerId) || 0) + 1);
  const all = rows.map((r) => listDto(r, counts, editorBy)).filter((d) => !query.gap || d.missingLanguages.includes(query.gap));
  return { data: all.slice(pg.offset, pg.offset + pg.limit), count: all.length };
}

async function detail(event, id) {
  const row = await store.find(event, id);
  const [sessions, editorBy, revisions] = await Promise.all([sessionsOf(row.id), editors([row]), store.revisions(event, id)]);
  return {
    ...listDto(row, new Map([[row.id, sessions.length]]), editorBy),
    sessions,
    revisions: revisions.map((r) => ({ id: r.id, version: r.version, action: r.action, at: r.createdAt, editedBy: r.editedBy })),
  };
}

module.exports = { store, list, detail };

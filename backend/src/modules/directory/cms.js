'use strict';

/**
 * Generic lifecycle for publishable CMS records (speakers, partners, FAQ, pages) — EV-002, EV-005, EV-006.
 * Every save bumps `version`, writes a ContentRevision snapshot and an audit entry, and announces
 * `content.changed` AFTER commit so the AI module can reindex.
 */
const { sequelize, models } = require('../../database');
const bus = require('../../shared/bus');
const audit = require('../../shared/services/audit');
const { notFound } = require('../../shared/errors');
const { isUuid } = require('../../shared/middleware/guard');
const { languagesOf, LOCALES } = require('../../shared/i18n');
const C = require('../../shared/constants');

const { ContentRevision } = models;

function cmsStore({ model, entityType, label, hooks = {} }) {
  const emit = (event, row, action) => {
    bus.emit('content.changed', { event, entityType, entityId: row.id, action });
    if (hooks.announce) hooks.announce(event, row, action);
  };

  const find = async (event, id, options = {}) => {
    const row = isUuid(id) ? await model.findOne({ where: { id, eventId: event.id }, ...options }) : null;
    if (!row) throw notFound(entityType);
    return row;
  };

  const record = async (req, row, action, { transaction, before, reason } = {}) => {
    await ContentRevision.create({ eventId: row.eventId, entityType, entityId: row.id, version: row.version, action, snapshot: row.toJSON(), editedBy: req.user.id }, { transaction });
    await audit.record(req, { action: `${entityType}.${action}`, objectType: entityType, objectId: row.id, objectLabel: label(row), before, after: row, reason, transaction });
  };

  /** Run a mutation in a transaction, then announce it. */
  const mutate = async (req, event, action, work) => {
    const row = await sequelize.transaction((transaction) => work(transaction));
    emit(event, row, action);
    return row;
  };

  return {
    find,

    create: (req, event, data) => mutate(req, event, 'created', async (transaction) => {
      const row = await model.create({ ...data, eventId: event.id, createdBy: req.user.id, updatedBy: req.user.id }, { transaction });
      await record(req, row, 'created', { transaction });
      return row;
    }),

    update: (req, event, id, data) => mutate(req, event, 'updated', async (transaction) => {
      const row = await find(event, id, { transaction, lock: transaction.LOCK.UPDATE });
      const before = row.toJSON();
      await row.update({ ...data, updatedBy: req.user.id, version: row.version + 1 }, { transaction });
      await record(req, row, 'updated', { transaction, before });
      return row;
    }),

    publish: (req, event, id) => mutate(req, event, 'published', async (transaction) => {
      const row = await find(event, id, { transaction, lock: transaction.LOCK.UPDATE });
      if (hooks.beforePublish) await hooks.beforePublish(event, row, transaction);
      if (row.status === C.CONTENT_STATUS.PUBLISHED) return row;
      await row.update({ status: C.CONTENT_STATUS.PUBLISHED, publishedAt: new Date(), publishedBy: req.user.id, updatedBy: req.user.id, version: row.version + 1 }, { transaction });
      await record(req, row, 'published', { transaction });
      return row;
    }),

    unpublish: (req, event, id) => mutate(req, event, 'unpublished', async (transaction) => {
      const row = await find(event, id, { transaction, lock: transaction.LOCK.UPDATE });
      if (hooks.beforeUnpublish) await hooks.beforeUnpublish(event, row, transaction);
      if (row.status === C.CONTENT_STATUS.DRAFT) return row;
      await row.update({ status: C.CONTENT_STATUS.DRAFT, updatedBy: req.user.id, version: row.version + 1 }, { transaction });
      await record(req, row, 'unpublished', { transaction });
      return row;
    }),

    remove: (req, event, id) => mutate(req, event, 'deleted', async (transaction) => {
      const row = await find(event, id, { transaction, lock: transaction.LOCK.UPDATE });
      if (hooks.beforeDelete) await hooks.beforeDelete(event, row, transaction);
      await row.destroy({ transaction });
      await record(req, row, 'deleted', { transaction, before: row.toJSON() });
      return row;
    }),

    revisions: async (event, id) => {
      const row = await find(event, id);
      return ContentRevision.findAll({ where: { eventId: event.id, entityType, entityId: row.id }, order: [['version', 'DESC'], ['createdAt', 'DESC']], limit: 100 });
    },
  };
}

/** Which of the two languages have text in every one of the given localized fields? (EN·AR chips, language gaps) */
const contentLanguages = (...fields) => LOCALES.filter((l) => fields.every((f) => languagesOf(f).includes(l)));

/** Escape LIKE wildcards in user input and wrap for a contains-search. */
const likePattern = (q) => `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;

module.exports = { cmsStore, contentLanguages, likePattern };

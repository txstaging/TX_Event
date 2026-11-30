'use strict';

/**
 * News Hub editorial workflow (NH-001..NH-016, SRS §7.4).
 * Invariants: nothing reaches attendees without a human approval (NH-005/NH-009), external items carry provenance
 * (NH-007, UAT-16), emergency alerts need an extra permission (NH-005), history is kept on correction/retraction (NH-010).
 *
 * The same workflow serves two scopes. Every function takes the scope as its `event` argument:
 *   - an Event row            → the organizer's News Hub of that event (rows with that `eventId`)
 *   - `PLATFORM` (below)       → the app's News tab written by the TX editorial team (M-13a/b): rows with
 *                               `scope = platform` and no event, a category, an optional related event.
 */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const { P } = require('../../shared/permissions');
const { can } = require('../../shared/middleware/guard');
const { languagesOf } = require('../../shared/i18n');
const { notFound, conflict, forbidden, unprocessable } = require('../../shared/errors');
const audit = require('../../shared/services/audit');
const bus = require('../../shared/bus');

const EXCERPT_LIMIT = 280;
const SNAPSHOT_FIELDS = ['feed', 'type', 'category', 'title', 'excerpt', 'body', 'audience', 'scheduledAt', 'sourceType', 'sourceUrl', 'sourceName', 'originalPublishedAt', 'linkedRecordType', 'linkedRecordId', 'isUrgent', 'aiAssisted', 'aiDisclosed', 'tags'];
const EDITABLE = [C.NEWS_STATUS.DRAFT, C.NEWS_STATUS.REVIEW];
const SOURCE_LABEL = { official: 'Official', session_record: 'Session record', speaker_record: 'Speaker record', external: 'External' };
const LINK_MODELS = { session: 'Session', speaker: 'Speaker', partner: 'Partner' };

/** The platform scope: no event, no organization; Arabic first («يحررها فريق TX · الشرق الأوسط»). */
const PLATFORM = Object.freeze({ id: null, organizationId: null, defaultLanguage: 'ar', fallbackLanguage: 'en', platform: true });
const PLATFORM_FIELDS = ['categoryKey', 'relatedEventId', 'relatedEventNote', 'readMinutes', 'featured', 'imageUrl', 'authorLabel'];
const isPlatform = (scope) => Boolean(scope && scope.platform);
/** Row filter of a scope — the tenant filter of event news, or "platform items only". */
const scopeWhere = (scope, extra = {}) => (isPlatform(scope) ? { ...extra, scope: C.NEWS_SCOPE.PLATFORM, eventId: null } : { ...extra, eventId: scope.id });
/** Domain events of platform items have their own names so event-scoped listeners never see an item without an event. */
const emitLive = (scope, item, extra = {}) => (isPlatform(scope) ? bus.emit('news.platform_published', { item, ...extra }) : bus.emit('news.published', { event: scope, item, ...extra }));

const isEmergency = (item) => item.type === 'alert' || item.isUrgent;
const snapshotOf = (item) => Object.fromEntries([...SNAPSHOT_FIELDS, ...(item.scope === C.NEWS_SCOPE.PLATFORM ? PLATFORM_FIELDS : [])].map((f) => [f, item[f]]));
const hasText = (v) => typeof v === 'string' && v.trim().length > 0;

// ── serialisation ────────────────────────────────────────────────────────────────────────

function serializeAdmin(item) {
  const author = item.author ? { id: item.author.id, name: item.author.fullName } : null;
  return {
    id: item.id,
    feed: item.feed,
    type: item.type,
    category: item.category,
    title: item.title,
    excerpt: item.excerpt,
    body: item.body,
    status: item.status,
    version: item.version,
    languages: languagesOf(item.title).map((l) => l.toUpperCase()),
    author,
    authorLabel: item.authorLabel || (author && author.name) || null,
    aiAssisted: item.aiAssisted,
    aiDisclosed: item.aiDisclosed,
    source: { type: item.sourceType, label: item.sourceType === 'external' && item.sourceName ? item.sourceName : SOURCE_LABEL[item.sourceType], name: item.sourceName, url: item.sourceUrl, originalPublishedAt: item.originalPublishedAt },
    linkedRecord: item.linkedRecordType ? { type: item.linkedRecordType, id: item.linkedRecordId } : null,
    deepLink: item.deepLink,
    audience: item.audience,
    scheduledAt: item.scheduledAt,
    publishedAt: item.publishedAt,
    retractedAt: item.retractedAt,
    retractReason: item.retractReason,
    isUrgent: item.isUrgent,
    tags: item.tags,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    ...(item.scope === C.NEWS_SCOPE.PLATFORM
      ? { scope: item.scope, categoryKey: item.categoryKey, relatedEventId: item.relatedEventId, relatedEventNote: item.relatedEventNote, readMinutes: item.readMinutes, featured: item.featured, imageUrl: item.imageUrl }
      : {}),
  };
}

// ── lookups & validation of references ───────────────────────────────────────────────────

const include = [{ model: models.User, as: 'author', attributes: ['id', 'fullName'] }];

async function findItem(event, id, opts = {}) {
  const item = await models.NewsItem.findOne({ where: scopeWhere(event, { id }), include, ...opts });
  if (!item) throw notFound('News item');
  return item;
}

/** Platform items: the category must be an active chip and the related event must exist (it may still be a draft). */
async function assertPlatformRefs(event, data) {
  if (!isPlatform(event)) return;
  if (data.categoryKey && !(await models.NewsCategory.count({ where: { key: data.categoryKey, active: true } }))) throw unprocessable('Unknown news category', 'INVALID_CATEGORY');
  if (data.relatedEventId && !(await models.Event.count({ where: { id: data.relatedEventId } }))) throw unprocessable('The related event does not exist', 'INVALID_RELATED_EVENT');
}

/** DEC-NH-01: a linked record must exist inside the SAME event. */
async function resolveLink(event, type, id) {
  if (!type || isPlatform(event)) return { linkedRecordType: null, linkedRecordId: null, deepLink: null };
  if (type === 'event') return { linkedRecordType: 'event', linkedRecordId: event.id, deepLink: `app://event/${event.id}` };
  if (!id) throw unprocessable('Choose the linked record', 'INVALID_LINKED_RECORD');
  const rec = await models[LINK_MODELS[type]].findOne({ where: { id, eventId: event.id } });
  if (!rec) throw unprocessable('The linked record does not exist in this event', 'INVALID_LINKED_RECORD');
  return { linkedRecordType: type, linkedRecordId: id, deepLink: `app://${type}/${id}` };
}

async function assertPassTypes(event, audience) {
  if (!audience || audience.all || isPlatform(event)) return;
  const n = await models.PassType.count({ where: { eventId: event.id, id: { [Op.in]: audience.passTypeIds } } });
  if (n !== audience.passTypeIds.length) throw unprocessable('Audience contains pass types of another event', 'INVALID_AUDIENCE');
}

async function writeVersion(item, user, transaction, { published = false } = {}) {
  await models.NewsVersion.create({
    newsItemId: item.id,
    version: item.version,
    status: item.status,
    snapshot: snapshotOf(item),
    aiAssisted: item.aiAssisted,
    sourceUrl: item.sourceUrl,
    originalPublishedAt: item.originalPublishedAt,
    editedBy: user ? user.id : null,
    publishedBy: published && user ? user.id : null,
  }, { transaction });
}

// ── list / read ──────────────────────────────────────────────────────────────────────────

async function list(event, query, pg) {
  const where = scopeWhere(event);
  for (const k of ['status', 'type', 'category', 'feed', 'categoryKey']) if (query[k]) where[k] = query[k];
  const and = [];
  if (query.language) and.push(sequelize.literal(`("NewsItem"."title"->>${sequelize.escape(query.language)}) <> ''`));
  if (query.q) {
    const like = `%${query.q.replace(/[%_\\]/g, '')}%`;
    and.push({ [Op.or]: [
      sequelize.where(sequelize.cast(sequelize.col('NewsItem.title'), 'text'), { [Op.iLike]: like }),
      { authorLabel: { [Op.iLike]: like } },
      { sourceName: { [Op.iLike]: like } },
    ] });
  }
  const [{ rows, count }, grouped] = await Promise.all([
    models.NewsItem.findAndCountAll({ where: { ...where, ...(and.length ? { [Op.and]: and } : {}) }, include, order: [['updatedAt', 'DESC']], limit: pg.limit, offset: pg.offset, distinct: true }),
    models.NewsItem.findAll({ where: scopeWhere(event), attributes: ['status', [sequelize.fn('COUNT', sequelize.col('id')), 'n']], group: ['status'], raw: true }),
  ]);
  const counts = Object.fromEntries(Object.values(C.NEWS_STATUS).map((s) => [s, 0]));
  grouped.forEach((g) => { counts[g.status] = Number(g.n); });
  return { rows: rows.map(serializeAdmin), count, counts };
}

async function detail(event, id) {
  const item = await findItem(event, id);
  const [versions, approvals] = await Promise.all([
    models.NewsVersion.findAll({ where: { newsItemId: item.id }, order: [['version', 'DESC']] }),
    models.NewsApproval.findAll({ where: { newsItemId: item.id }, order: [['createdAt', 'DESC']] }),
  ]);
  const names = await userNames([...versions.map((v) => v.editedBy), ...approvals.map((a) => a.reviewerId)]);
  return {
    ...serializeAdmin(item),
    checks: checksFor(item, event),
    versions: versions.map((v) => ({ version: v.version, status: v.status, editedBy: names.get(v.editedBy) || null, at: v.createdAt, sourceUrl: v.sourceUrl, originalPublishedAt: v.originalPublishedAt, aiAssisted: v.aiAssisted, snapshot: v.snapshot })),
    approvals: approvals.map((a) => ({ version: a.version, stage: a.stage, decision: a.decision, reviewer: names.get(a.reviewerId) || null, note: a.note, at: a.createdAt })),
  };
}

async function userNames(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const users = await models.User.findAll({ where: { id: { [Op.in]: unique } }, attributes: ['id', 'fullName'] });
  return new Map(users.map((u) => [u.id, u.fullName]));
}

// ── "Before publishing" checklist (NH-009) ───────────────────────────────────────────────

function checksFor(item, event) {
  const ok = (key, label) => ({ key, label, status: 'ok' });
  const fail = (key, label, message, status = 'error') => ({ key, label, status, message });
  const def = event.defaultLanguage;
  const other = def === 'en' ? 'ar' : 'en';
  const items = [];

  items.push(hasText(item.title && item.title[def]) ? ok('headline', 'Headline present') : fail('headline', 'Headline present', `Headline in ${def.toUpperCase()} is missing`));
  items.push(hasText(item.title && item.title[other]) ? ok('headline_translation', 'Headline EN / AR present') : fail('headline_translation', 'Headline EN / AR present', `Headline in ${other.toUpperCase()} is missing (fallback language will be shown)`, 'warning'));
  const tooLong = ['en', 'ar'].some((l) => item.excerpt && item.excerpt[l] && item.excerpt[l].length > EXCERPT_LIMIT);
  items.push(tooLong ? fail('excerpt_limit', 'Excerpt within limit', `Excerpt must be at most ${EXCERPT_LIMIT} characters`) : ok('excerpt_limit', 'Excerpt within limit'));

  const needsLink = !isPlatform(event) && item.feed === C.NEWS_FEED.EVENT_NEWS && !['announcement', 'alert'].includes(item.type);
  items.push(needsLink && !item.linkedRecordType ? fail('linked_record', 'Linked record', 'Link this item to a session, speaker, partner or the event (DEC-NH-01)') : ok('linked_record', 'Linked record'));
  items.push(item.aiAssisted && !item.aiDisclosed ? fail('ai_disclosed', 'AI use disclosed', 'This item used AI drafting: tick "AI-assisted" disclosure') : ok('ai_disclosed', 'AI use disclosed'));

  const provenanceOk = item.sourceType !== 'external' || (isHttpUrl(item.sourceUrl) && item.originalPublishedAt && new Date(item.originalPublishedAt) <= new Date());
  items.push(provenanceOk ? ok('provenance', 'Source link and original date') : fail('provenance', 'Source link and original date', 'External items need a valid source URL and the original publication date (NH-007)'));

  if (isPlatform(event)) {
    items.push(item.categoryKey ? ok('category', 'Category chosen') : fail('category', 'Category chosen', 'Choose the category the article is filed under'));
    const hasBody = ['en', 'ar'].some((l) => hasText(item.body && item.body[l]));
    items.push(hasBody ? ok('body', 'Article text present') : fail('body', 'Article text present', 'Write the article text'));
  }

  const errors = items.filter((i) => i.status === 'error');
  return { items, errorCount: errors.length, canPublish: errors.length === 0 };
}

function isHttpUrl(v) {
  try {
    return ['http:', 'https:'].includes(new URL(v).protocol);
  } catch (err) {
    return false;
  }
}

/** UAT-16: provenance is checked first so the caller always sees MISSING_PROVENANCE, whatever the state. */
function assertPublishable(item, event) {
  const checks = checksFor(item, event);
  const provenance = checks.items.find((c) => c.key === 'provenance');
  if (provenance.status === 'error') throw unprocessable(provenance.message, 'MISSING_PROVENANCE', { checks: checks.items });
  if (!checks.canPublish) throw unprocessable('Fix the items in the "Before publishing" checklist first', 'PUBLISH_CHECKS_FAILED', { checks: checks.items });
}

// ── create / update ──────────────────────────────────────────────────────────────────────

async function create(req, event, data) {
  const link = await resolveLink(event, data.linkedRecordType, data.linkedRecordId);
  await assertPassTypes(event, data.audience);
  await assertPlatformRefs(event, data);
  // Platform articles are signed by the editorial team unless the editor names an author.
  const scoped = isPlatform(event) ? { scope: C.NEWS_SCOPE.PLATFORM, authorLabel: data.authorLabel || null } : { scope: C.NEWS_SCOPE.EVENT, authorLabel: req.user.fullName };
  const item = await sequelize.transaction(async (transaction) => {
    const row = await models.NewsItem.create({
      ...data, ...link, audience: data.audience || { all: true }, eventId: event.id, status: C.NEWS_STATUS.DRAFT, version: 1,
      authorId: req.user.id, ...scoped, createdBy: req.user.id, updatedBy: req.user.id,
    }, { transaction });
    await writeVersion(row, req.user, transaction);
    await audit.record(req, { action: 'news.created', objectType: 'news_item', objectId: row.id, after: { status: row.status, type: row.type }, transaction });
    return row;
  });
  return serializeAdmin(await findItem(event, item.id));
}

/** Apply content edits to a locked item; editing an approved/scheduled item sends it back to draft (re-approval). */
async function applyEdit(req, item, patch, { transaction, action = 'news.updated' }) {
  const before = item.status;
  Object.assign(item, patch);
  if (!EDITABLE.includes(before)) {
    item.status = C.NEWS_STATUS.DRAFT;
    if (patch.scheduledAt === undefined) item.scheduledAt = null;
  }
  item.version += 1;
  item.updatedBy = req.user.id;
  await item.save({ transaction });
  await writeVersion(item, req.user, transaction);
  await audit.record(req, { action, objectType: 'news_item', objectId: item.id, before: { status: before }, after: { status: item.status, version: item.version }, transaction });
}

async function update(req, event, id, data) {
  const touched = Object.keys(data);
  await assertPlatformRefs(event, data);
  const result = await sequelize.transaction(async (transaction) => {
    const item = await models.NewsItem.findOne({ where: scopeWhere(event, { id }), transaction, lock: transaction.LOCK.UPDATE });
    if (!item) throw notFound('News item');
    if ([C.NEWS_STATUS.PUBLISHED, C.NEWS_STATUS.CORRECTED, C.NEWS_STATUS.RETRACTED].includes(item.status)) throw conflict('Published items are changed with a correction, not an edit', 'NEWS_NOT_EDITABLE');
    const patch = { ...data };
    if (touched.includes('linkedRecordType') || touched.includes('linkedRecordId')) {
      const type = 'linkedRecordType' in data ? data.linkedRecordType : item.linkedRecordType;
      const recordId = 'linkedRecordId' in data ? data.linkedRecordId : item.linkedRecordId;
      Object.assign(patch, await resolveLink(event, type, recordId));
    }
    await assertPassTypes(event, patch.audience);
    await applyEdit(req, item, patch, { transaction });
    return item;
  });
  return serializeAdmin(await findItem(event, result.id));
}

// ── workflow transitions ─────────────────────────────────────────────────────────────────

function assertTransition(item, to) {
  if (!C.canTransition(C.NEWS_TRANSITIONS, item.status, to)) throw conflict(`A ${item.status} item cannot move to ${to}`, 'INVALID_STATE_TRANSITION');
}

/** Emergency alerts and urgent operational items need emergency_publishing (NH-005). */
async function assertAlertPermission(req, item) {
  if (isEmergency(item) && !can(req, P.NEWS_ALERT)) {
    await audit.denied(req, 'news.alert_publish_denied', { objectType: 'news_item', objectId: item.id, reason: 'missing permission: news.alert' });
    throw forbidden('Publishing alerts and urgent updates needs the emergency publishing permission', 'EMERGENCY_PUBLISHING_REQUIRED');
  }
}

/** Run `fn(item, transaction)` on the row locked FOR UPDATE and return the refreshed serialised item. */
async function withLockedItem(event, id, fn) {
  const item = await sequelize.transaction(async (transaction) => {
    const row = await models.NewsItem.findOne({ where: scopeWhere(event, { id }), transaction, lock: transaction.LOCK.UPDATE });
    if (!row) throw notFound('News item');
    await fn(row, transaction);
    return row;
  });
  return item;
}

const transitionAudit = (req, item, action, from, extra = {}, transaction) =>
  audit.record(req, { action, objectType: 'news_item', objectId: item.id, before: { status: from }, after: { status: item.status, version: item.version, ...extra }, transaction });

async function submit(req, event, id) {
  const row = await withLockedItem(event, id, async (item, transaction) => {
    assertTransition(item, C.NEWS_STATUS.REVIEW);
    const from = item.status;
    await item.update({ status: C.NEWS_STATUS.REVIEW }, { transaction });
    await transitionAudit(req, item, 'news.submitted', from, {}, transaction);
  });
  return serializeAdmin(await findItem(event, row.id));
}

async function decide(req, event, id, decision, note) {
  const row = await withLockedItem(event, id, async (item, transaction) => {
    const to = decision === 'approved' ? C.NEWS_STATUS.APPROVED : C.NEWS_STATUS.DRAFT;
    if (decision === 'approved') assertPublishable(item, event);
    assertTransition(item, to);
    const from = item.status;
    await item.update({ status: to }, { transaction });
    await models.NewsApproval.create({ newsItemId: item.id, version: item.version, decision, reviewerId: req.user.id, note: note || null }, { transaction });
    await transitionAudit(req, item, decision === 'approved' ? 'news.approved' : 'news.changes_requested', from, {}, transaction);
  });
  return serializeAdmin(await findItem(event, row.id));
}

const approve = (req, event, id, note) => decide(req, event, id, 'approved', note);
const requestChanges = (req, event, id, note) => decide(req, event, id, 'changes_requested', note);

async function schedule(req, event, id, scheduledAt) {
  const when = new Date(scheduledAt);
  if (when <= new Date()) throw unprocessable('Schedule a time in the future', 'INVALID_SCHEDULE');
  const row = await withLockedItem(event, id, async (item, transaction) => {
    assertPublishable(item, event);
    assertTransition(item, C.NEWS_STATUS.SCHEDULED);
    await assertAlertPermission(req, item);
    const from = item.status;
    await item.update({ status: C.NEWS_STATUS.SCHEDULED, scheduledAt: when }, { transaction });
    await transitionAudit(req, item, 'news.scheduled', from, { scheduledAt: when }, transaction);
  });
  return serializeAdmin(await findItem(event, row.id));
}

/** Move an approved/scheduled item live. `req` is null for the scheduler (permissions were checked when scheduling). */
async function publishLocked(req, event, item, transaction) {
  const from = item.status;
  const actor = req ? req.user : null;
  item.set({ status: C.NEWS_STATUS.PUBLISHED, publishedAt: new Date(), publishedBy: actor ? actor.id : item.publishedBy, scheduledAt: null, version: item.version + 1 });
  await item.save({ transaction });
  await writeVersion(item, actor, transaction, { published: true });
  await audit.record(req, { eventId: event.id, organizationId: event.organizationId, actorLabel: actor ? undefined : 'Scheduler', action: 'news.published', objectType: 'news_item', objectId: item.id, before: { status: from }, after: { status: item.status, version: item.version }, transaction });
  transaction.afterCommit(() => emitLive(event, item));
}

async function publish(req, event, id) {
  const row = await withLockedItem(event, id, async (item, transaction) => {
    assertPublishable(item, event);
    assertTransition(item, C.NEWS_STATUS.PUBLISHED);
    await assertAlertPermission(req, item);
    await publishLocked(req, event, item, transaction);
  });
  return serializeAdmin(await findItem(event, row.id));
}

/** Scheduler entry point: publish every due scheduled item (safe to run on several instances). */
async function publishDue() {
  const due = await models.NewsItem.findAll({ where: { status: C.NEWS_STATUS.SCHEDULED, scheduledAt: { [Op.lte]: new Date() } }, attributes: ['id', 'eventId'], limit: 100 });
  let published = 0;
  for (const d of due) {
    const event = d.eventId ? await models.Event.findByPk(d.eventId) : PLATFORM;
    try {
      await sequelize.transaction(async (transaction) => {
        const item = await models.NewsItem.findOne({ where: { id: d.id, status: C.NEWS_STATUS.SCHEDULED }, transaction, lock: { level: transaction.LOCK.UPDATE, of: models.NewsItem }, skipLocked: true });
        if (!item) return;
        assertPublishable(item, event);
        await publishLocked(null, event, item, transaction);
        published += 1;
      });
    } catch (err) {
      // An item that became invalid since scheduling goes back to draft instead of failing every tick.
      await models.NewsItem.update({ status: C.NEWS_STATUS.DRAFT, scheduledAt: null }, { where: { id: d.id, status: C.NEWS_STATUS.SCHEDULED } });
      await audit.record(null, { eventId: event.id, organizationId: event.organizationId, actorLabel: 'Scheduler', action: 'news.schedule_failed', objectType: 'news_item', objectId: d.id, result: 'failed', reason: err.code || err.message });
    }
  }
  return published;
}

/** NH-010: a correction keeps the item live, records the reason and bumps the version. */
async function correct(req, event, id, data) {
  const row = await withLockedItem(event, id, async (item, transaction) => {
    assertTransition(item, C.NEWS_STATUS.CORRECTED);
    const { note, ...changes } = data;
    const from = item.status;
    item.set({ ...changes, status: C.NEWS_STATUS.CORRECTED, version: item.version + 1, updatedBy: req.user.id });
    assertPublishable(item, event);
    await item.save({ transaction });
    await writeVersion(item, req.user, transaction, { published: true });
    await transitionAudit(req, item, 'news.corrected', from, { note }, transaction);
    transaction.afterCommit(() => emitLive(event, item, { corrected: true }));
  });
  return serializeAdmin(await findItem(event, row.id));
}

/** UAT-17: retracted items leave every active feed immediately; the record and versions stay. */
async function retract(req, event, id, reason) {
  const row = await withLockedItem(event, id, async (item, transaction) => {
    assertTransition(item, C.NEWS_STATUS.RETRACTED);
    const from = item.status;
    item.set({ status: C.NEWS_STATUS.RETRACTED, retractedAt: new Date(), retractedBy: req.user.id, retractReason: reason, version: item.version + 1 });
    await item.save({ transaction });
    await writeVersion(item, req.user, transaction);
    await transitionAudit(req, item, 'news.retracted', from, { reason }, transaction);
    transaction.afterCommit(() => (isPlatform(event) ? bus.emit('news.platform_retracted', { item }) : bus.emit('news.retracted', { event, item })));
  });
  return serializeAdmin(await findItem(event, row.id));
}

/** «مميز»: put a platform article in (or take it out of) the featured slot of the feed (M-13a). Not a content change, so no new version. */
async function setFeatured(req, event, id, featured) {
  const row = await withLockedItem(event, id, async (item, transaction) => {
    const before = item.featured;
    await item.update({ featured, updatedBy: req.user.id }, { transaction });
    await audit.record(req, { action: 'news.featured_changed', objectType: 'news_item', objectId: item.id, before: { featured: before }, after: { featured }, transaction });
  });
  return serializeAdmin(await findItem(event, row.id));
}

// ── AI suggestions → draft (NH-008) ──────────────────────────────────────────────────────

/** Copy the chosen suggestions of a succeeded job into the draft. This is the ONLY place AI text enters an item. */
async function insertSuggestions(req, event, id, jobId, wanted) {
  const job = await models.AIJob.findOne({ where: { id: jobId, eventId: event.id, type: 'news_enrich' } });
  if (!job || !job.input || job.input.newsItemId !== id) throw notFound('AI suggestions');
  if (job.status !== C.AI_JOB_STATUS.SUCCEEDED) throw conflict('These suggestions are not ready', 'AI_JOB_NOT_READY');
  const sug = job.output.suggestions || {};
  const row = await withLockedItem(event, id, async (item, transaction) => {
    if (!EDITABLE.includes(item.status)) throw conflict('Suggestions can only be inserted into a draft or an item in review', 'NEWS_NOT_EDITABLE');
    const patch = {};
    if (wanted.includes('excerpt') && sug.excerpt) patch.excerpt = { ...item.excerpt, ...sug.excerpt };
    if (wanted.includes('tags') && sug.tags) patch.tags = [...new Set([...(item.tags || []), ...sug.tags])].slice(0, 10);
    if (wanted.includes('translation') && sug.translation) {
      const t = sug.translation;
      patch.title = { ...item.title, [t.language]: t.title || (item.title || {})[t.language] };
      patch.excerpt = { ...(patch.excerpt || item.excerpt), [t.language]: t.excerpt || ((patch.excerpt || item.excerpt) || {})[t.language] };
    }
    if (!Object.keys(patch).length) throw unprocessable('The chosen suggestions are empty', 'NOTHING_TO_INSERT');
    await applyEdit(req, item, { ...patch, aiAssisted: true }, { transaction, action: 'news.ai_inserted' });
  });
  return serializeAdmin(await findItem(event, row.id));
}

module.exports = { PLATFORM, list, detail, create, update, submit, approve, requestChanges, schedule, publish, publishDue, correct, retract, setFeatured, insertSuggestions, findItem, checksFor, serializeAdmin, isEmergency };

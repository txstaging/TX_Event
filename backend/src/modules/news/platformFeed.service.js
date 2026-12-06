'use strict';

/**
 * The app's News tab (M-13a feed, M-13b article): platform-wide editorial items written by the TX team.
 * Only published/corrected `scope = platform` items are ever returned. Readers must be signed in (M-13d) — the
 * routes enforce that. A related event is shown only while that event is publicly visible.
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const config = require('../../config');
const { pick } = require('../../shared/i18n');
const { notFound, conflict } = require('../../shared/errors');
const audit = require('../../shared/services/audit');

const VISIBLE_EVENT_STATUSES = [C.EVENT_STATUS.PUBLISHED, C.EVENT_STATUS.OPEN, C.EVENT_STATUS.CLOSED];
const DEFAULT_AUTHOR = { ar: 'فريق تحرير TX', en: 'TX Editorial Team' };
const WORDS_PER_MINUTE = 200;
const FALLBACK = 'ar';

const liveWhere = (extra = {}) => ({ scope: C.NEWS_SCOPE.PLATFORM, eventId: null, status: { [Op.in]: C.NEWS_LIVE_STATUSES }, ...extra });
const text = (value, lang) => pick(value, lang, FALLBACK).text;

/** Reading time of a text: 200 words a minute, never less than one minute. */
function readMinutesOf(body) {
  const words = (String(body || '').match(/[\p{L}\p{N}]+/gu) || []).length;
  return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
}

/** The article text as blocks: one paragraph per line break of the editor's text. */
const blocksOf = (body) => String(body || '').split(/\n+/).map((s) => s.trim()).filter(Boolean).map((t) => ({ type: 'paragraph', text: t }));

async function categoryMap(lang) {
  const rows = await models.NewsCategory.findAll();
  return new Map(rows.map((c) => [c.key, { key: c.key, name: text(c.name, lang) || c.key }]));
}

/** Related events the reader may see: public status and not hidden by the platform. */
async function visibleEvents(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const rows = await models.Event.findAll({ where: { id: { [Op.in]: unique }, hiddenByPlatform: false, status: { [Op.in]: VISIBLE_EVENT_STATUSES } } });
  return new Map(rows.map((e) => [e.id, e]));
}

function serialize(item, lang, { categories, events, detail = false }) {
  const event = item.relatedEventId ? events.get(item.relatedEventId) : null;
  const body = text(item.body, lang);
  const out = {
    id: item.id,
    title: text(item.title, lang),
    excerpt: text(item.excerpt, lang),
    category: item.categoryKey ? categories.get(item.categoryKey) || { key: item.categoryKey, name: item.categoryKey } : null,
    publishedAt: item.publishedAt,
    readMinutes: item.readMinutes || readMinutesOf(body),
    author: item.authorLabel || DEFAULT_AUTHOR[lang] || DEFAULT_AUTHOR.ar,
    imageUrl: item.imageUrl,
    corrected: item.status === C.NEWS_STATUS.CORRECTED,
    relatedEvent: event ? { id: event.id, name: pick(event.name, lang, event.defaultLanguage).text, coverImageUrl: event.coverImageUrl || null } : null,
  };
  if (detail) {
    out.body = blocksOf(body);
    out.tags = item.tags;
    if (event) Object.assign(out.relatedEvent, { startsAt: event.startsAt, endsAt: event.endsAt, timezone: event.timezone, city: event.city, note: text(item.relatedEventNote, lang) });
    out.shareUrl = `${config.appBaseUrl.replace(/\/+$/, '')}/news/${item.id}`;
  }
  return out;
}

async function categories(lang) {
  const rows = await models.NewsCategory.findAll({ where: { active: true }, order: [['sortOrder', 'ASC'], ['key', 'ASC']] });
  return rows.map((c) => ({ key: c.key, name: text(c.name, lang) || c.key }));
}

/**
 * Feed: `featured` (the newest item an editor flagged, else the newest item) is returned next to the list and
 * left out of it, so the big card is never repeated below.
 */
async function list({ query, lang, pg }) {
  const where = liveWhere(query.category ? { categoryKey: query.category } : {});
  const order = [['publishedAt', 'DESC'], ['id', 'ASC']];
  const featured = (await models.NewsItem.findOne({ where: { ...where, featured: true }, order })) || (await models.NewsItem.findOne({ where, order }));
  const { rows, count } = await models.NewsItem.findAndCountAll({ where: featured ? { ...where, id: { [Op.ne]: featured.id } } : where, order, limit: pg.limit, offset: pg.offset });
  const all = featured ? [featured, ...rows] : rows;
  const ctx = { categories: await categoryMap(lang), events: await visibleEvents(all.map((r) => r.relatedEventId)) };
  return { featured: featured ? serialize(featured, lang, ctx) : null, rows: rows.map((r) => serialize(r, lang, ctx)), count };
}

async function findLive(id) {
  const item = await models.NewsItem.findOne({ where: liveWhere({ id }) });
  if (!item) throw notFound('News item');
  return item;
}

async function get({ id, lang }) {
  const item = await findLive(id);
  const ctx = { categories: await categoryMap(lang), events: await visibleEvents([item.relatedEventId]), detail: true };
  return { item, view: serialize(item, lang, ctx) };
}

// ── categories (platform team) ───────────────────────────────────────────────────────────

const serializeCategory = (c) => ({ id: c.id, key: c.key, name: c.name, sortOrder: c.sortOrder, active: c.active });

async function adminCategories() {
  return (await models.NewsCategory.findAll({ order: [['sortOrder', 'ASC'], ['key', 'ASC']] })).map(serializeCategory);
}

async function createCategory(req, data) {
  if (await models.NewsCategory.count({ where: { key: data.key } })) throw conflict('A category with this key already exists', 'CATEGORY_EXISTS');
  const row = await models.NewsCategory.create(data);
  await audit.record(req, { action: 'news_category.created', objectType: 'news_category', objectId: row.id, objectLabel: row.key, after: serializeCategory(row) });
  return serializeCategory(row);
}

async function loadCategory(key) {
  const row = await models.NewsCategory.findOne({ where: { key } });
  if (!row) throw notFound('News category');
  return row;
}

async function updateCategory(req, key, patch) {
  const row = await loadCategory(key);
  const before = serializeCategory(row);
  await row.update(patch);
  await audit.record(req, { action: 'news_category.updated', objectType: 'news_category', objectId: row.id, objectLabel: row.key, before, after: serializeCategory(row) });
  return serializeCategory(row);
}

/** A category that articles still use is switched off (`active: false`) instead of deleted. */
async function deleteCategory(req, key) {
  const row = await loadCategory(key);
  if (await models.NewsItem.count({ where: { scope: C.NEWS_SCOPE.PLATFORM, categoryKey: key } })) throw conflict('Articles use this category: deactivate it instead', 'CATEGORY_IN_USE');
  await row.destroy();
  await audit.record(req, { action: 'news_category.deleted', objectType: 'news_category', objectId: row.id, objectLabel: row.key, before: serializeCategory(row) });
}

module.exports = { categories, list, get, findLive, readMinutesOf, blocksOf, visibleEvents, liveWhere, adminCategories, createCategory, updateCategory, deleteCategory, VISIBLE_EVENT_STATUSES, DEFAULT_AUTHOR };

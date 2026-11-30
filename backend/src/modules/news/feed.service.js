'use strict';

/**
 * Attendee news feed (NH-003, NH-006, NH-007, NH-015, NH-016, SRS §7.4).
 * Only published/corrected items of THIS event, filtered by the caller's passes. Urgent operational items always sort
 * first. Sponsored items are flagged. Only excerpts of third-party articles are returned, with source link + date.
 */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const access = require('../commerce/access.service');
const { pick } = require('../../shared/i18n');
const { notFound } = require('../../shared/errors');

const SOURCE_LABEL = { official: 'Official', session_record: 'Session record', speaker_record: 'Speaker record', external: 'External' };

/** Items for everyone, or whose audience lists one of the caller's pass types. */
function audienceFilter(passTypeIds) {
  const everyone = sequelize.literal(`("NewsItem"."audience"->'all') = 'true'::jsonb`);
  if (!passTypeIds.length) return everyone;
  const ids = passTypeIds.map((id) => sequelize.escape(id)).join(', ');
  return { [Op.or]: [everyone, sequelize.literal(`jsonb_exists_any("NewsItem"."audience"->'passTypeIds', ARRAY[${ids}]::text[])`)] };
}

const FILTERS = {
  official: { sourceType: 'official' },
  sessions: { [Op.or]: [{ sourceType: 'session_record' }, { linkedRecordType: 'session' }] },
  sponsors: { type: 'sponsored' },
  industry: { type: 'industry' },
};

function serialize(item, lang, event, { detail = false } = {}) {
  const title = pick(item.title, lang, event.defaultLanguage);
  const out = {
    id: item.id,
    feed: item.feed,
    type: item.type,
    category: item.category,
    title: title.text,
    language: title.language,
    excerpt: pick(item.excerpt, lang, event.defaultLanguage).text,
    isUrgent: item.isUrgent,
    sponsored: item.type === 'sponsored' || Boolean(item.sponsorPartnerId),
    corrected: item.status === C.NEWS_STATUS.CORRECTED,
    aiDisclosed: item.aiAssisted && item.aiDisclosed,
    publishedAt: item.publishedAt,
    source: { type: item.sourceType, label: item.sourceType === 'external' && item.sourceName ? item.sourceName : SOURCE_LABEL[item.sourceType], url: item.sourceUrl, originalPublishedAt: item.originalPublishedAt },
    linkedRecord: item.linkedRecordType ? { type: item.linkedRecordType, id: item.linkedRecordId } : null,
    deepLink: item.deepLink,
    tags: item.tags,
  };
  // NH-016: never republish a third-party article body.
  if (detail && item.sourceType !== 'external') out.body = pick(item.body, lang, event.defaultLanguage).text;
  return out;
}

async function passTypesOf(user, event) {
  return user ? access.holderPassTypeIds(user.id, event.id) : [];
}

async function list({ event, user, query, lang, pg }) {
  const passTypeIds = await passTypesOf(user, event);
  const and = [audienceFilter(passTypeIds)];
  if (query.filter) and.push(FILTERS[query.filter]);
  const where = { eventId: event.id, status: { [Op.in]: C.NEWS_LIVE_STATUSES }, [Op.and]: and };
  if (query.feed) where.feed = query.feed;
  const { rows, count } = await models.NewsItem.findAndCountAll({
    where,
    // §7.4: urgent items first, never re-ranked below other content.
    order: [['isUrgent', 'DESC'], ['publishedAt', 'DESC']],
    limit: pg.limit,
    offset: pg.offset,
  });
  return { rows: rows.map((r) => serialize(r, lang, event)), count };
}

async function get({ event, user, id, lang, detail = true }) {
  const passTypeIds = await passTypesOf(user, event);
  const item = await models.NewsItem.findOne({ where: { id, eventId: event.id, status: { [Op.in]: C.NEWS_LIVE_STATUSES }, [Op.and]: [audienceFilter(passTypeIds)] } });
  if (!item) throw notFound('News item');
  return { item, view: serialize(item, lang, event, { detail }) };
}

module.exports = { list, get };

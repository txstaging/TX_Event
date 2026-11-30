'use strict';

/**
 * News Hub: NewsItem, NewsVersion, NewsApproval, NewsSource.
 * Two feeds (operational / event_news). Nothing is published without human approval (NH-005, NH-009).
 */
const { Model } = require('sequelize');
const { col, opts } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  class NewsItem extends Model {
    static associate(m) {
      NewsItem.belongsTo(m.User, { foreignKey: 'authorId', as: 'author' });
      NewsItem.hasMany(m.NewsVersion, { foreignKey: 'newsItemId', as: 'versions' });
      NewsItem.hasMany(m.NewsApproval, { foreignKey: 'newsItemId', as: 'approvals' });
    }
  }
  NewsItem.init(
    {
      id: col.pk(),
      /** null for platform items (`scope = platform`): the app's News tab written by the TX team (M-13a). */
      eventId: col.fk(true),
      scope: col.enum(C.NEWS_SCOPE, 'event'),
      feed: col.enum(C.NEWS_FEED, 'event_news'),
      type: col.enum(C.NEWS_TYPE, 'announcement'),
      category: col.str(60),
      title: col.json({}),
      excerpt: col.json({}),
      body: col.json({}),
      status: col.enum(C.NEWS_STATUS, 'draft'),
      /** Latest saved version number; each save/transition writes a NewsVersion. */
      version: col.int(1),
      /** NH-007 / NH-009: provenance. `official` items are authored by the organizer; others need a source URL. */
      sourceType: col.strReq(30, { defaultValue: 'official' }), // official | session_record | speaker_record | external
      sourceUrl: col.str(1000),
      sourceName: col.str(160),
      originalPublishedAt: col.date(),
      /** DEC-NH-01: every item links to a record on the platform. */
      linkedRecordType: col.str(40), // session | speaker | partner | event
      linkedRecordId: col.fk(true),
      deepLink: col.str(300),
      /** { all: true } or { passTypeIds: [...] } (NH-003 target audience). */
      audience: col.json({ all: true }),
      scheduledAt: col.date(),
      publishedAt: col.date(),
      publishedBy: col.fk(true),
      retractedAt: col.date(),
      retractedBy: col.fk(true),
      retractReason: col.str(300),
      authorId: col.fk(true),
      authorLabel: col.str(160),
      aiAssisted: col.bool(false),
      aiDisclosed: col.bool(false),
      /** Urgent operational items keep organizer priority and cannot be suppressed by personalisation (§7.4). */
      isUrgent: col.bool(false),
      sponsorPartnerId: col.fk(true),
      tags: col.json([]),
      // ── platform items only (M-13a/b) ──
      /** NewsCategory.key — the chip the article is filed under. */
      categoryKey: col.str(60),
      /** «فعالية مرتبطة»: shown to readers only while that event is publicly visible. */
      relatedEventId: col.fk(true),
      /** Editor's one-liner under the related event, e.g. «لقاءات مباشرة مع المستثمرين». */
      relatedEventNote: col.json({}),
      /** Editor override; when null it is computed from the body. */
      readMinutes: col.intNull(),
      featured: col.bool(false),
      imageUrl: col.str(500),
      createdBy: col.fk(true),
      updatedBy: col.fk(true),
    },
    opts(sequelize, 'NewsItem', 'news_items', { indexes: [{ fields: ['event_id', 'status'] }, { fields: ['event_id', 'feed', 'published_at'] }, { fields: ['scheduled_at'] }, { fields: ['scope', 'status', 'published_at'] }] }),
  );

  /** Chips of the app's News tab («استثمار», «تقنية», «نصائح», «الإمارات» …) — edited by the platform team. */
  class NewsCategory extends Model {}
  NewsCategory.init(
    {
      id: col.pk(),
      key: col.strReq(60, { unique: true }),
      name: col.json({}), // { en, ar }
      sortOrder: col.int(0),
      active: col.bool(true),
    },
    opts(sequelize, 'NewsCategory', 'news_categories'),
  );

  class NewsVersion extends Model {}
  NewsVersion.init(
    {
      id: col.pk(),
      newsItemId: col.fk(),
      version: col.int(1),
      status: col.enum(C.NEWS_STATUS, 'draft'),
      snapshot: col.json({}),
      aiAssisted: col.bool(false),
      sourceUrl: col.str(1000),
      originalPublishedAt: col.date(),
      editedBy: col.fk(true),
      publishedBy: col.fk(true),
    },
    opts(sequelize, 'NewsVersion', 'news_versions', { updatedAt: false, indexes: [{ unique: true, fields: ['news_item_id', 'version'] }] }),
  );

  class NewsApproval extends Model {}
  NewsApproval.init(
    {
      id: col.pk(),
      newsItemId: col.fk(),
      version: col.int(1),
      stage: col.strReq(40, { defaultValue: 'editor_review' }),
      decision: col.enum({ approved: 'approved', rejected: 'rejected', changes_requested: 'changes_requested' }),
      reviewerId: col.fk(true),
      note: col.text(),
    },
    opts(sequelize, 'NewsApproval', 'news_approvals', { updatedAt: false, indexes: [{ fields: ['news_item_id'] }] }),
  );

  /** Allow-listed external feeds (P1, NH-011). */
  class NewsSource extends Model {}
  NewsSource.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      name: col.strReq(160),
      kind: col.strReq(20, { defaultValue: 'rss' }),
      url: col.strReq(1000),
      enabled: col.bool(false),
      lastFetchedAt: col.date(),
    },
    opts(sequelize, 'NewsSource', 'news_sources', { indexes: [{ fields: ['event_id'] }] }),
  );

  return { NewsItem, NewsCategory, NewsVersion, NewsApproval, NewsSource };
}

module.exports = { define };

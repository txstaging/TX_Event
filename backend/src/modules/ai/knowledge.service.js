'use strict';

/**
 * Knowledge index (AIC-002, AIC-010, UAT-01). Chunks are rebuilt ONLY from published, event-scoped records:
 * drafts, other events and ticket rules (served by the backend API, AIC-004) are never indexed.
 */
const { Op, QueryTypes } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const { LOCALES } = require('../../shared/i18n');
const cfg = require('./config.service');
const { stripInstructions, tokenize, forms, containsTerm } = require('./safety');

const LIVE_NEWS = C.NEWS_LIVE_STATUSES;
/** A chunk must contain at least half of the question's terms to be used at all (avoids echoing generic words). */
const MIN_COVERAGE = 0.5;
const txt = (v, lang) => (v && typeof v === 'object' ? v[lang] || '' : v || '');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const when = (rec) => rec.lastVerifiedAt || rec.publishedAt || rec.updatedAt || new Date();

/**
 * One chunk per language the record has text in. `fields` are localised values or plain strings;
 * `build(lang)` returns {title, content}; records without any text in a language are skipped.
 */
function perLanguage(base, build) {
  const out = [];
  for (const language of LOCALES) {
    const built = build(language);
    if (!built || !built.title) continue;
    out.push({ ...base, language, title: clip(built.title, 300), content: built.content || built.title });
  }
  return out;
}

const joinParts = (parts) => parts.filter(Boolean).join('\n');

// ── per-source builders (each returns chunk rows for one event) ──────────────────────────

async function agendaChunks(eventId) {
  const [sessions, rooms, links, speakers] = await Promise.all([
    models.Session.findAll({ where: { eventId, status: { [Op.in]: ['published', 'cancelled'] } } }),
    models.Room.findAll({ where: { eventId } }),
    models.SessionSpeaker.findAll({ include: [{ model: models.Session, as: 'session', attributes: [], where: { eventId } }] }),
    models.Speaker.findAll({ where: { eventId, status: 'published' } }),
  ]);
  const roomBy = new Map(rooms.map((r) => [r.id, r]));
  const speakerBy = new Map(speakers.map((s) => [s.id, s]));
  const out = [];
  for (const s of sessions) {
    const names = (lang) => links.filter((l) => l.sessionId === s.id).map((l) => speakerBy.get(l.speakerId)).filter(Boolean).map((sp) => txt(sp.fullName, lang)).filter(Boolean);
    const base = { sourceType: 'agenda', sourceId: s.id, version: s.version, deepLink: `app://session/${s.id}`, trusted: true, lastVerifiedAt: when(s) };
    out.push(...perLanguage(base, (lang) => ({
      title: txt(s.title, lang),
      content: joinParts([
        txt(s.title, lang),
        s.status === 'cancelled' ? 'This session is cancelled.' : '',
        txt(s.description, lang),
        `Starts ${s.startsAt.toISOString()} ends ${s.endsAt.toISOString()}.`,
        s.roomId && roomBy.get(s.roomId) ? `Room: ${txt(roomBy.get(s.roomId).name, lang)}.` : '',
        names(lang).length ? `Speakers: ${names(lang).join(', ')}.` : '',
      ]),
    })));
  }
  for (const sp of speakers) {
    const base = { sourceType: 'agenda', sourceId: sp.id, version: sp.version, deepLink: `app://speaker/${sp.id}`, trusted: true, lastVerifiedAt: when(sp) };
    out.push(...perLanguage(base, (lang) => ({
      title: txt(sp.fullName, lang),
      content: joinParts([txt(sp.fullName, lang), txt(sp.title, lang), sp.company, txt(sp.bio, lang)]),
    })));
  }
  return out;
}

async function venueChunks(eventId) {
  const venues = await models.Venue.findAll({ where: { eventId, status: 'published' } });
  const ids = venues.map((v) => v.id);
  const [rooms, zones] = await Promise.all([
    models.Room.findAll({ where: { eventId, venueId: { [Op.in]: ids } } }),
    models.VenueZone.findAll({ where: { eventId, venueId: { [Op.in]: ids } } }),
  ]);
  const out = [];
  for (const v of venues) {
    const base = { sourceType: 'venue', sourceId: v.id, version: v.version, deepLink: `app://venue/${v.id}`, trusted: true, lastVerifiedAt: when(v) };
    out.push(...perLanguage(base, (lang) => ({
      title: txt(v.name, lang),
      content: joinParts([txt(v.name, lang), v.city, txt(v.address, lang), txt(v.accessibilityNotes, lang)]),
    })));
  }
  const venueBy = new Map(venues.map((v) => [v.id, v]));
  const zoneBy = new Map(zones.map((z) => [z.id, z]));
  for (const r of rooms) {
    const v = venueBy.get(r.venueId);
    const base = { sourceType: 'venue', sourceId: r.id, version: v.version, deepLink: `app://venue/${v.id}?room=${r.id}`, trusted: true, lastVerifiedAt: when(v) };
    out.push(...perLanguage(base, (lang) => ({
      title: txt(r.name, lang),
      content: joinParts([
        `${txt(r.name, lang)} is in ${txt(v.name, lang)}.`,
        r.floorLabel ? `Floor: ${r.floorLabel}.` : '',
        r.zoneId && zoneBy.get(r.zoneId) ? `Zone: ${txt(zoneBy.get(r.zoneId).name, lang)}.` : '',
        r.capacity ? `Capacity ${r.capacity}.` : '',
      ]),
    })));
  }
  return out;
}

async function faqChunks(eventId) {
  const rows = await models.FaqItem.findAll({ where: { eventId, status: 'published' } });
  return rows.flatMap((f) => perLanguage(
    { sourceType: 'faq', sourceId: f.id, version: f.version, deepLink: `app://faq/${f.id}`, trusted: true, lastVerifiedAt: when(f) },
    (lang) => ({ title: txt(f.question, lang), content: joinParts([txt(f.question, lang), txt(f.answer, lang)]) }),
  ));
}

async function pageChunks(eventId) {
  const rows = await models.CmsPage.findAll({ where: { eventId, status: 'published' } });
  return rows.flatMap((p) => perLanguage(
    { sourceType: 'info_pages', sourceId: p.id, version: p.version, deepLink: `app://page/${p.slug}`, trusted: true, lastVerifiedAt: when(p) },
    (lang) => ({ title: txt(p.title, lang), content: joinParts([txt(p.title, lang), txt(p.body, lang)]) }),
  ));
}

/** Only items every attendee may read are indexed (audience-restricted news would leak). Excerpts only (NH-016). */
async function newsChunks(eventId) {
  const rows = await models.NewsItem.findAll({ where: { eventId, status: { [Op.in]: LIVE_NEWS } } });
  return rows.filter((n) => n.audience && n.audience.all === true).flatMap((n) => perLanguage(
    // Non-official text is third-party data: flagged untrusted and stripped of instructions (UAT-14).
    { sourceType: 'news', sourceId: n.id, version: n.version, deepLink: n.deepLink || `app://news/${n.id}`, trusted: n.sourceType === 'official', lastVerifiedAt: n.publishedAt || n.updatedAt },
    (lang) => {
      const title = stripInstructions(txt(n.title, lang)).text;
      return { title, content: joinParts([title, stripInstructions(txt(n.excerpt, lang)).text]) };
    },
  ));
}

async function exhibitorChunks(eventId) {
  const [partners, booths] = await Promise.all([models.Partner.findAll({ where: { eventId, status: 'published' } }), models.Booth.findAll({ where: { eventId } })]);
  const boothBy = new Map(booths.map((b) => [b.id, b]));
  return partners.flatMap((p) => perLanguage(
    { sourceType: 'exhibitors', sourceId: p.id, version: p.version, deepLink: `app://partner/${p.id}`, trusted: false, lastVerifiedAt: when(p) },
    (lang) => {
      const name = txt(p.name, lang);
      return {
        title: name,
        content: joinParts([name, p.category, p.boothId && boothBy.get(p.boothId) ? `Booth ${boothBy.get(p.boothId).code}.` : '', stripInstructions(txt(p.description, lang)).text]),
      };
    },
  ));
}

const BUILDERS = { agenda: agendaChunks, venue: venueChunks, faq: faqChunks, info_pages: pageChunks, news: newsChunks, exhibitors: exhibitorChunks };

/** Which source types a `content.changed` entity affects. */
const ENTITY_SOURCES = {
  session: ['agenda'], speaker: ['agenda'], venue: ['venue'], room: ['venue'], zone: ['venue'], faq: ['faq'], page: ['info_pages'], cms_page: ['info_pages'],
  news: ['news'], partner: ['exhibitors'], booth: ['exhibitors'],
};

/**
 * Rebuild the chunks of one event. `types` limits the work; `respectManual` skips sources with a manual freshness rule
 * (they only refresh on an explicit reindex / forced rebuild).
 */
async function rebuild(eventId, { types, respectManual = false } = {}) {
  const sources = await cfg.ensureSources(eventId);
  const result = {};
  for (const src of sources) {
    if (!BUILDERS[src.type] || (types && !types.includes(src.type))) continue;
    if (respectManual && src.freshnessRule === 'manual') continue;
    const rows = src.included ? await BUILDERS[src.type](eventId) : [];
    await sequelize.transaction(async (transaction) => {
      await models.KnowledgeChunk.destroy({ where: { eventId, sourceType: src.type }, transaction });
      if (rows.length) await models.KnowledgeChunk.bulkCreate(rows.map((r) => ({ ...r, eventId })), { transaction });
      const items = new Set(rows.map((r) => r.sourceId)).size;
      await src.update({ itemCount: items, lastIndexedAt: new Date(), lastVerifiedAt: rows.length ? new Date() : src.lastVerifiedAt }, { transaction });
    });
    result[src.type] = rows.length;
  }
  return result;
}

// ── retrieval ────────────────────────────────────────────────────────────────────────────

/**
 * Full-text retrieval (`simple` config also works for Arabic) with an ILIKE fallback.
 * The eventId filter is part of the WHERE clause, so ranking never sees other events' chunks (UAT-01).
 * Returns chunks with a `coverage` score = share of query tokens found in the chunk.
 */
async function search(eventId, question, { language = 'en', limit = 5 } = {}) {
  const tokens = tokenize(question);
  if (!tokens.length) return { chunks: [], tokens };
  const types = await cfg.indexableTypes(eventId);
  if (!types.length) return { chunks: [], tokens };

  const tsQuery = tokens.flatMap(forms).map((t) => `${t.replace(/[^\p{L}\p{N}]/gu, '')}:*`).filter((t) => t.length > 2).join(' | ');
  const common = 'event_id = :eventId AND source_type IN (:types)';
  const select = 'id, source_type AS "sourceType", source_id AS "sourceId", version, language, title, content, deep_link AS "deepLink", trusted, last_verified_at AS "lastVerifiedAt"';
  let rows = [];
  if (tsQuery) {
    rows = await sequelize.query(
      `SELECT ${select}, ts_rank(to_tsvector('simple', title || ' ' || content), to_tsquery('simple', :tsQuery)) AS rank
         FROM knowledge_chunks WHERE ${common} AND to_tsvector('simple', title || ' ' || content) @@ to_tsquery('simple', :tsQuery)
        ORDER BY rank DESC LIMIT 40`,
      { replacements: { eventId, types, tsQuery }, type: QueryTypes.SELECT },
    );
  }
  if (!rows.length) {
    const likes = tokens.flatMap(forms).map((t) => `%${t.replace(/[%_\\]/g, '')}%`);
    rows = await sequelize.query(
      `SELECT ${select}, 0 AS rank FROM knowledge_chunks WHERE ${common} AND (title ILIKE ANY(ARRAY[:likes]) OR content ILIKE ANY(ARRAY[:likes])) LIMIT 40`,
      { replacements: { eventId, types, likes }, type: QueryTypes.SELECT },
    );
  }
  const chunks = rows
    .map((r) => {
      const hay = `${r.title} ${r.content}`.toLowerCase();
      const hit = tokens.filter((t) => containsTerm(hay, t)).length;
      return { ...r, coverage: hit / tokens.length, langBoost: r.language === language ? 1 : 0 };
    })
    .filter((r) => r.coverage >= MIN_COVERAGE)
    .sort((a, b) => b.coverage + b.langBoost * 0.25 - (a.coverage + a.langBoost * 0.25) || Number(b.rank) - Number(a.rank));
  // One chunk per record: the question's language wins over the other translation.
  const seen = new Set();
  const unique = chunks.filter((c) => (seen.has(c.sourceId) ? false : seen.add(c.sourceId)));
  return { chunks: unique.slice(0, limit), tokens };
}

module.exports = { rebuild, search, ENTITY_SOURCES, BUILDERS };

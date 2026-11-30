'use strict';

/**
 * Attendee-facing directory & content (published content only; drafts are 404):
 * speakers (M-11e), partners, venues (EV-008), venue map (M-11f), FAQ, pages and global search.
 */
const express = require('express');
const { Op } = require('sequelize');
const { z } = require('zod');
const { asyncHandler, ok } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { optionalAuth } = require('../../shared/middleware/auth');
const { publicEvent, isUuid } = require('../../shared/middleware/guard');
const { requestLanguage, pick } = require('../../shared/i18n');
const { notFound } = require('../../shared/errors');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const { likePattern } = require('./cms');
const map = require('./map.service');

const router = express.Router();
const { Speaker, Partner, Booth, VenueZone, Venue, Room, FaqItem, CmsPage, Session, SessionSpeaker } = models;
const PUBLISHED = C.CONTENT_STATUS.PUBLISHED;
const guardPublic = [optionalAuth, publicEvent];

const ctx = (req) => ({ event: req.ctx.event, lang: requestLanguage(req, req.ctx.event.defaultLanguage) });
const text = (value, { lang, event }) => pick(value, lang, event.defaultLanguage).text;

const findPublished = async (model, req, extra = {}) => {
  const row = isUuid(req.params.id) ? await model.findOne({ where: { id: req.params.id, eventId: req.ctx.event.id, status: PUBLISHED, ...extra } }) : null;
  if (!row) throw notFound(model.name);
  return row;
};

// ── speakers ────────────────────────────────────────────────
const speakerCard = (s, c) => ({ id: s.id, fullName: text(s.fullName, c), title: text(s.title, c), company: s.company, role: s.role, photoUrl: s.photoUrl });

/** Published sessions per speaker id — «جلستان» on the speakers grid (M-11e). Drafts and cancelled sessions do not count. */
async function sessionCounts(eventId, speakerIds) {
  const counts = new Map();
  if (!speakerIds.length) return counts;
  const links = await SessionSpeaker.findAll({
    where: { speakerId: { [Op.in]: speakerIds } },
    attributes: ['speakerId'],
    include: [{ model: Session, as: 'session', attributes: [], required: true, where: { eventId, status: C.SESSION_STATUS.PUBLISHED } }],
  });
  for (const l of links) counts.set(l.speakerId, (counts.get(l.speakerId) || 0) + 1);
  return counts;
}

router.get('/events/:eventId/speakers', ...guardPublic, validate({ query: z.object({ q: z.string().trim().max(100).optional() }).passthrough() }), asyncHandler(async (req, res) => {
  const c = ctx(req);
  const where = { eventId: c.event.id, status: PUBLISHED };
  if (req.query.role) where.role = String(req.query.role);
  if (req.query.q) {
    // M-11e search field: name (any language) or company
    const like = { [Op.iLike]: likePattern(req.query.q) };
    where[Op.and] = [{ [Op.or]: [sequelize.where(sequelize.cast(sequelize.col('full_name'), 'text'), like), { company: like }] }];
  }
  const rows = await Speaker.findAll({ where, order: [['createdAt', 'ASC']] });
  const counts = await sessionCounts(c.event.id, rows.map((s) => s.id));
  ok(res, rows.map((s) => ({ ...speakerCard(s, c), sessionCount: counts.get(s.id) || 0 })));
}));

// ── venue map (mobile M-11f) ────────────────────────────────
router.get('/events/:eventId/map', ...guardPublic, validate({ query: z.object({ floor: z.string().trim().max(40).optional() }).passthrough() }), asyncHandler(async (req, res) => {
  const c = ctx(req);
  ok(res, await map.venueMap(c.event, req.user, c.lang, { floor: req.query.floor }));
}));

router.get('/events/:eventId/speakers/:id', ...guardPublic, asyncHandler(async (req, res) => {
  const c = ctx(req);
  const s = await findPublished(Speaker, req);
  const links = await SessionSpeaker.findAll({ where: { speakerId: s.id } });
  const sessions = links.length ? await Session.findAll({ where: { id: { [Op.in]: links.map((l) => l.sessionId) }, eventId: c.event.id, status: C.SESSION_STATUS.PUBLISHED }, order: [['startsAt', 'ASC']] }) : [];
  // `email` is private (EV-002): never part of the attendee payload
  ok(res, {
    ...speakerCard(s, c), bio: text(s.bio, c), linkedinUrl: s.linkedinUrl, websiteUrl: s.websiteUrl,
    sessions: sessions.map((x) => ({ id: x.id, title: text(x.title, c), startsAt: x.startsAt, endsAt: x.endsAt, roomId: x.roomId })),
  });
}));

// ── partners ────────────────────────────────────────────────
async function partnerCards(rows, c, withZone) {
  const booths = await Booth.findAll({ where: { id: { [Op.in]: rows.map((r) => r.boothId).filter(Boolean) } } });
  const zones = withZone && booths.length ? await VenueZone.findAll({ where: { id: { [Op.in]: booths.map((b) => b.zoneId).filter(Boolean) } } }) : [];
  const boothBy = new Map(booths.map((b) => [b.id, b]));
  const zoneBy = new Map(zones.map((z) => [z.id, z]));
  return rows.map((p) => {
    const b = boothBy.get(p.boothId);
    return {
      id: p.id, kind: p.kind, name: text(p.name, c), category: p.category, tier: p.tier, logoUrl: p.logoUrl, websiteUrl: p.websiteUrl,
      ...(withZone ? { description: text(p.description, c) } : {}),
      booth: b ? { code: b.code, ...(withZone ? { locationNote: text(b.locationNote, c), zone: zoneBy.has(b.zoneId) ? text(zoneBy.get(b.zoneId).name, c) : null } : {}) } : null,
    };
  });
}

router.get('/events/:eventId/partners', ...guardPublic, validate({ query: z.object({ kind: z.enum(C.values(C.PARTNER_KIND)).optional() }).passthrough() }), asyncHandler(async (req, res) => {
  const c = ctx(req);
  const where = { eventId: c.event.id, status: PUBLISHED, ...(req.query.kind ? { kind: req.query.kind } : {}) };
  ok(res, await partnerCards(await Partner.findAll({ where, order: [['tier', 'ASC'], ['createdAt', 'ASC']] }), c, false));
}));

router.get('/events/:eventId/partners/:id', ...guardPublic, asyncHandler(async (req, res) => {
  const c = ctx(req);
  ok(res, (await partnerCards([await findPublished(Partner, req)], c, true))[0]);
}));

// ── venues (EV-008) ─────────────────────────────────────────
router.get('/events/:eventId/venues', ...guardPublic, asyncHandler(async (req, res) => {
  const c = ctx(req);
  const venues = await Venue.findAll({ where: { eventId: c.event.id, status: PUBLISHED }, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']] });
  const [zones, rooms] = await Promise.all([VenueZone.findAll({ where: { eventId: c.event.id }, order: [['sortOrder', 'ASC']] }), Room.findAll({ where: { eventId: c.event.id }, order: [['sortOrder', 'ASC']] })]);
  ok(res, venues.map((vn) => ({
    id: vn.id, name: text(vn.name, c), city: vn.city, address: text(vn.address, c), floors: vn.floors, mapUrl: vn.mapUrl,
    latitude: vn.latitude, longitude: vn.longitude, accessibility: text(vn.accessibilityNotes, c),
    zones: zones.filter((z) => z.venueId === vn.id).map((z) => ({
      id: z.id, code: z.code, name: text(z.name, c), floor: z.floor,
      rooms: rooms.filter((r) => r.zoneId === z.id).map((r) => ({ id: r.id, name: text(r.name, c), capacity: r.capacity, floor: r.floorLabel })),
    })),
    unzonedRooms: rooms.filter((r) => r.venueId === vn.id && !r.zoneId).map((r) => ({ id: r.id, name: text(r.name, c), capacity: r.capacity, floor: r.floorLabel })),
  })));
}));

// ── FAQ & pages ─────────────────────────────────────────────
router.get('/events/:eventId/faq', ...guardPublic, asyncHandler(async (req, res) => {
  const c = ctx(req);
  const where = { eventId: c.event.id, status: PUBLISHED, ...(req.query.category ? { category: String(req.query.category) } : {}) };
  const rows = await FaqItem.findAll({ where, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']] });
  ok(res, rows.map((f) => ({ id: f.id, question: text(f.question, c), answer: text(f.answer, c), category: f.category, lastVerifiedAt: f.lastVerifiedAt })));
}));

router.get('/events/:eventId/pages/:slug', ...guardPublic, asyncHandler(async (req, res) => {
  const c = ctx(req);
  const page = await CmsPage.findOne({ where: { eventId: c.event.id, slug: String(req.params.slug).toLowerCase(), status: PUBLISHED } });
  if (!page) throw notFound('Page');
  ok(res, { id: page.id, slug: page.slug, kind: page.kind, title: text(page.title, c), body: text(page.body, c), lastVerifiedAt: page.lastVerifiedAt, updatedAt: page.updatedAt });
}));

// ── search (people search belongs to networking) ────────────
router.get('/events/:eventId/search', ...guardPublic, validate({ query: z.object({ q: z.string().trim().min(2).max(120) }).passthrough() }), asyncHandler(async (req, res) => {
  const c = ctx(req);
  const like = { [Op.iLike]: likePattern(req.query.q) };
  const match = (...cols) => ({ [Op.or]: cols.map((col) => sequelize.where(sequelize.cast(sequelize.col(col), 'text'), like)) });
  const base = { eventId: c.event.id, status: PUBLISHED };
  const limit = 10;
  const [sessions, speakers, partners, faq, pages] = await Promise.all([
    Session.findAll({ where: { ...base, [Op.and]: [match('title', 'description')] }, order: [['startsAt', 'ASC']], limit }),
    Speaker.findAll({ where: { ...base, [Op.and]: [{ [Op.or]: [match('full_name', 'title', 'bio'), { company: like }] }] }, limit }),
    Partner.findAll({ where: { ...base, [Op.and]: [{ [Op.or]: [match('name', 'description'), { category: like }] }] }, limit }),
    FaqItem.findAll({ where: { ...base, [Op.and]: [match('question', 'answer')] }, limit }),
    CmsPage.findAll({ where: { ...base, [Op.and]: [match('title', 'body')] }, limit }),
  ]);
  ok(res, {
    sessions: sessions.map((s) => ({ id: s.id, title: text(s.title, c), startsAt: s.startsAt, endsAt: s.endsAt })),
    speakers: speakers.map((s) => speakerCard(s, c)),
    partners: partners.map((p) => ({ id: p.id, kind: p.kind, name: text(p.name, c), category: p.category })),
    faq: faq.map((f) => ({ id: f.id, question: text(f.question, c) })),
    pages: pages.map((p) => ({ id: p.id, slug: p.slug, title: text(p.title, c) })),
  });
}));

module.exports = router;

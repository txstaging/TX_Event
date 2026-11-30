'use strict';

/**
 * FAQ (AIC-03 "FAQ management", EV-001) and CMS pages (practical info / legal).
 *   /v1/admin/events/:eventId/faq   /v1/admin/events/:eventId/pages
 */
const express = require('express');
const { Op } = require('sequelize');
const { asyncHandler, ok, created, noContent, paginated, parsePagination, buildMeta } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { guard } = require('../../shared/middleware/guard');
const { P } = require('../../shared/permissions');
const { conflict } = require('../../shared/errors');
const { LOCALES } = require('../../shared/i18n');
const { sequelize, models } = require('../../database');
const { cmsStore, contentLanguages, likePattern } = require('./cms');
const v = require('./directory.validation');

const router = express.Router();
const { FaqItem, CmsPage } = models;

const faq = cmsStore({ model: FaqItem, entityType: 'faq', label: (r) => r.question.en || r.question.ar });
const pages = cmsStore({ model: CmsPage, entityType: 'page', label: (r) => r.slug });

const faqDto = (r) => {
  const languages = contentLanguages(r.question, r.answer);
  return { ...r.toJSON(), languages, missingLanguages: LOCALES.filter((l) => !languages.includes(l)), verified: Boolean(r.lastVerifiedAt) };
};

const pageDto = (r) => {
  const languages = contentLanguages(r.title, r.body);
  return { ...r.toJSON(), languages, missingLanguages: LOCALES.filter((l) => !languages.includes(l)) };
};

/** One admin resource: list / get / create / patch / delete / publish / unpublish / revisions. */
function mountResource(path, { store, model, dto, createSchema, updateSchema, listSchema, listWhere, beforeSave, extraRoutes }) {
  const base = `/admin/events/:eventId/${path}`;
  const event = (req) => req.ctx.event;

  router.get(base, ...guard(P.CONTENT_READ), validate({ query: listSchema }), asyncHandler(async (req, res) => {
    const rows = await model.findAll({ where: { eventId: event(req).id, ...(await listWhere(req.query)) }, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']] });
    const filtered = rows.map(dto).filter((d) => (!req.query.language || d.languages.includes(req.query.language)) && (!req.query.missing || d.missingLanguages.includes(req.query.missing)));
    const pg = parsePagination(req.query, { maxSize: 200 });
    paginated(res, filtered.slice(pg.offset, pg.offset + pg.limit), buildMeta(pg, filtered.length));
  }));
  router.get(`${base}/:id`, ...guard(P.CONTENT_READ), asyncHandler(async (req, res) => ok(res, dto(await store.find(event(req), req.params.id)))));
  router.post(base, ...guard(P.CONTENT_WRITE), validate({ body: createSchema }), asyncHandler(async (req, res) => {
    await beforeSave(event(req), req.body);
    created(res, dto(await store.create(req, event(req), req.body)));
  }));
  router.patch(`${base}/:id`, ...guard(P.CONTENT_WRITE), validate({ body: updateSchema }), asyncHandler(async (req, res) => {
    await beforeSave(event(req), req.body, req.params.id);
    ok(res, dto(await store.update(req, event(req), req.params.id, req.body)));
  }));
  router.delete(`${base}/:id`, ...guard(P.CONTENT_WRITE), asyncHandler(async (req, res) => { await store.remove(req, event(req), req.params.id); noContent(res); }));
  router.post(`${base}/:id/publish`, ...guard(P.CONTENT_PUBLISH), asyncHandler(async (req, res) => ok(res, dto(await store.publish(req, event(req), req.params.id)))));
  router.post(`${base}/:id/unpublish`, ...guard(P.CONTENT_PUBLISH), asyncHandler(async (req, res) => ok(res, dto(await store.unpublish(req, event(req), req.params.id)))));
  router.get(`${base}/:id/revisions`, ...guard(P.CONTENT_READ), asyncHandler(async (req, res) => ok(res, await store.revisions(event(req), req.params.id))));
  if (extraRoutes) extraRoutes(base, event);
}

const textSearch = (columns, q) => ({ [Op.or]: columns.map((c) => sequelize.where(sequelize.cast(sequelize.col(c), 'text'), { [Op.iLike]: likePattern(q) })) });

mountResource('faq', {
  store: faq, model: FaqItem, dto: faqDto, createSchema: v.createFaq, updateSchema: v.updateFaq, listSchema: v.listFaq,
  listWhere: async (q) => ({
    ...(q.status ? { status: q.status } : {}), ...(q.category ? { category: q.category } : {}),
    ...(q.q ? { [Op.and]: [textSearch(['question', 'answer'], q.q)] } : {}),
  }),
  beforeSave: async () => {},
  // AIC-03 "verified" column: stamp today's date without touching the content
  extraRoutes: (base, event) => router.post(`${base}/:id/verify`, ...guard(P.CONTENT_WRITE), asyncHandler(async (req, res) => ok(res, faqDto(await faq.update(req, event(req), req.params.id, { lastVerifiedAt: new Date() }))))),
});

mountResource('pages', {
  store: pages, model: CmsPage, dto: pageDto, createSchema: v.createPage, updateSchema: v.updatePage,
  listSchema: v.listFaq,
  listWhere: async (q) => ({ ...(q.status ? { status: q.status } : {}), ...(q.q ? { [Op.and]: [textSearch(['title', 'body'], q.q)] } : {}) }),
  beforeSave: async (event, data, selfId) => {
    if (!data.slug) return;
    const clash = await CmsPage.findOne({ where: { eventId: event.id, slug: data.slug } });
    if (clash && clash.id !== selfId) throw conflict('A page with this slug already exists', 'PAGE_SLUG_TAKEN');
  },
});

module.exports = router;

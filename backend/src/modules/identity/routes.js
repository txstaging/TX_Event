'use strict';

/**
 * Platform administration, organization settings, team & roles.
 *
 *  Platform admin
 *    GET|POST  /v1/platform/organizations           (PA-01)
 *    PATCH     /v1/platform/organizations/:orgId
 *    GET       /v1/platform/events                  (PA-02)
 *    POST      /v1/platform/events/:eventId/hide|show,   DELETE /v1/platform/events/:eventId
 *  Organization (owner)
 *    GET|PATCH /v1/organizations/:orgId             (ST-01)
 *    POST      /v1/organizations/:orgId/users/:userId/disable|enable      (AU-L6)
 *  Team (per event)
 *    GET|POST  /v1/admin/events/:eventId/team       (US-01, US-02)
 *    PATCH|DELETE /v1/admin/events/:eventId/team/:userId
 *    GET       /v1/admin/events/:eventId/roles/matrix   (US-03)
 */
const express = require('express');
const { z } = require('zod');
const { asyncHandler, ok, created, noContent, paginated, parsePagination, buildMeta } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate, requirePlatformAdmin } = require('../../shared/middleware/auth');
const { guard, isUuid } = require('../../shared/middleware/guard');
const { P, permissionMatrix } = require('../../shared/permissions');
const { notFound, forbidden } = require('../../shared/errors');
const { ROLE, USER_STATUS, ORG_STATUS, EVENT_STATUS, values } = require('../../shared/constants');
const { models } = require('../../database');
const { i18nStringOptional } = require('../../shared/i18n');
const service = require('./identity.service');

const router = express.Router();

const uuid = z.string().uuid();

/** Public organizer profile shown in the mobile app (M-08e). `verified` is not here: only the platform admin sets it. */
const organizerProfile = {
  about: i18nStringOptional(1000),
  logoUrl: z.string().trim().url().max(500).regex(/^https?:\/\//i, 'Must be an http(s) URL').nullable(),
  city: z.string().trim().max(100).nullable(),
  foundedYear: z.number().int().min(1800).max(new Date().getUTCFullYear()).nullable(),
};
const emailSchema = z.string().trim().toLowerCase().email().max(255);

// ── Platform admin ──────────────────────────────────────────
const platform = [authenticate, requirePlatformAdmin];

router.get('/platform/organizations', ...platform, asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query);
  const { rows, count } = await service.listOrganizations({ q: req.query.q, status: req.query.status, limit: pg.limit, offset: pg.offset });
  paginated(res, rows, buildMeta(pg, count));
}));

router.post('/platform/organizations', ...platform, validate({
  body: z.object({
    name: z.string().trim().min(2).max(160),
    nameAr: z.string().trim().max(160).optional(),
    ownerName: z.string().trim().min(2).max(160),
    ownerEmail: emailSchema,
    defaults: z.record(z.any()).optional(),
  }),
}), asyncHandler(async (req, res) => created(res, await service.createOrganization(req, req.body))));

router.patch('/platform/organizations/:orgId', ...platform, validate({
  params: z.object({ orgId: uuid }),
  // `verified` = «جهة منظّمة موثّقة» (M-08e): this route is the only place it can be set
  body: z.object({ name: z.string().trim().min(2).max(160), nameAr: z.string().trim().max(160).nullable(), status: z.enum(values(ORG_STATUS)), verified: z.boolean(), ...organizerProfile }).partial(),
}), asyncHandler(async (req, res) => {
  const org = await models.Organization.findByPk(req.params.orgId);
  if (!org) throw notFound('Organization');
  const { status, ...rest } = req.body;
  if (Object.keys(rest).length) await service.updateOrganization(req, org, rest);
  if (status && status !== org.status) await service.setOrganizationStatus(req, org, status);
  ok(res, org);
}));

router.get('/platform/events', ...platform, asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query);
  const { rows, count } = await service.listAllEvents({ ...req.query, limit: pg.limit, offset: pg.offset });
  paginated(res, rows, buildMeta(pg, count));
}));

const platformEvent = async (req) => {
  if (!isUuid(req.params.eventId)) throw notFound('Event');
  const event = await models.Event.findByPk(req.params.eventId);
  if (!event) throw notFound('Event');
  return event;
};
router.post('/platform/events/:eventId/hide', ...platform, asyncHandler(async (req, res) => ok(res, await service.setEventVisibility(req, await platformEvent(req), true))));
router.post('/platform/events/:eventId/show', ...platform, asyncHandler(async (req, res) => ok(res, await service.setEventVisibility(req, await platformEvent(req), false))));
router.delete('/platform/events/:eventId', ...platform, asyncHandler(async (req, res) => { await service.deleteEvent(req, await platformEvent(req)); noContent(res); }));

// ── Organization (owner) ────────────────────────────────────
/** Loads :orgId and requires platform admin or an organization-wide Owner role. */
async function orgOwner(req, res, next) {
  try {
    if (!isUuid(req.params.orgId)) return next(notFound('Organization'));
    const org = await models.Organization.findByPk(req.params.orgId);
    if (!org) return next(notFound('Organization'));
    if (!req.user.isPlatformAdmin) {
      const owner = await models.RoleAssignment.count({ where: { userId: req.user.id, organizationId: org.id, eventId: null, role: ROLE.OWNER } });
      if (!owner) return next(notFound('Organization')); // do not reveal other tenants
    }
    req.ctx.organization = org;
    return next();
  } catch (err) {
    return next(err);
  }
}

router.get('/organizations/:orgId', authenticate, orgOwner, asyncHandler(async (req, res) => ok(res, req.ctx.organization)));
router.patch('/organizations/:orgId', authenticate, orgOwner, validate({
  body: z.object({
    name: z.string().trim().min(2).max(160),
    nameAr: z.string().trim().max(160).nullable(),
    ...organizerProfile,
    // ST-01 "Defaults for new events" + brand assets
    defaults: z.object({
      language: z.enum(['en', 'ar']), fallbackLanguage: z.enum(['en', 'ar']), timezone: z.string().max(60), currency: z.string().length(3),
      brand: z.object({ logoUrl: z.string().url().nullable(), primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable() }).partial(),
      legalNotices: z.record(z.any()),
    }).partial(),
  }).partial(),
}), asyncHandler(async (req, res) => ok(res, await service.updateOrganization(req, req.ctx.organization, req.body))));

const userStatusRoute = (status) => asyncHandler(async (req, res) => ok(res, await service.setUserStatus(req, req.ctx.organization, req.params.userId, status)));
router.post('/organizations/:orgId/users/:userId/disable', authenticate, orgOwner, validate({ params: z.object({ orgId: uuid, userId: uuid }) }), userStatusRoute(USER_STATUS.DISABLED));
router.post('/organizations/:orgId/users/:userId/enable', authenticate, orgOwner, validate({ params: z.object({ orgId: uuid, userId: uuid }) }), userStatusRoute(USER_STATUS.ACTIVE));

// ── Team & roles (per event) ────────────────────────────────
const extra = z.array(z.enum(['supervisor', 'emergency_publishing', 'finance_access', 'content_create'])).max(4);
const assignable = z.enum(service.ASSIGNABLE_ROLES);

router.get('/admin/events/:eventId/team', ...guard(P.TEAM_READ), asyncHandler(async (req, res) => {
  const members = await service.listTeam(req.ctx.event, { q: req.query.q, role: req.query.role });
  ok(res, members);
}));

router.post('/admin/events/:eventId/team', ...guard(P.TEAM_WRITE), validate({
  body: z.object({ fullName: z.string().trim().min(2).max(160), email: emailSchema, role: assignable, permissions: extra.default([]) }),
}), asyncHandler(async (req, res) => {
  // Only the owner may hand out extra permissions (supervisor, emergency publishing).
  if (req.body.permissions.length && !req.ctx.permissions.has(P.SUPERVISOR_GRANT)) throw forbidden('Only the organizer owner can grant extra permissions');
  created(res, await service.addTeamMember(req, req.ctx.event, req.body));
}));

router.patch('/admin/events/:eventId/team/:userId', ...guard(P.TEAM_WRITE), validate({
  params: z.object({ eventId: uuid, userId: uuid }),
  body: z.object({ role: assignable, permissions: extra, assignmentId: uuid }).partial(),
}), asyncHandler(async (req, res) => {
  if (req.body.permissions && !req.ctx.permissions.has(P.SUPERVISOR_GRANT)) throw forbidden('Only the organizer owner can grant extra permissions');
  ok(res, await service.updateTeamMember(req, req.ctx.event, req.params.userId, req.body));
}));

router.delete('/admin/events/:eventId/team/:userId', ...guard(P.TEAM_WRITE), validate({ params: z.object({ eventId: uuid, userId: uuid }) }), asyncHandler(async (req, res) => {
  await service.removeTeamMember(req, req.ctx.event, req.params.userId);
  noContent(res);
}));

router.get('/admin/events/:eventId/roles/matrix', ...guard(P.TEAM_READ), (req, res) => ok(res, permissionMatrix()));

module.exports = router;

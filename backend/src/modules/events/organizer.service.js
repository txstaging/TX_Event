'use strict';

/**
 * GET /v1/organizers/:orgId — public organizer profile (mobile M-08e «جهة منظّمة موثّقة»).
 *
 * An organizer exists for the app only when the organization is active and has at least one visible event
 * (published / open / closed, not hidden by the platform); otherwise the answer is 404, so a guessed id never
 * confirms a tenant. Only figures of visible events are counted.
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const { pick } = require('../../shared/i18n');
const { notFound } = require('../../shared/errors');
const { isUuid } = require('../../shared/middleware/guard');
const { ACCESS_TICKET_STATUSES } = require('../../shared/middleware/eventAccess');
const catalog = require('./catalog.service');

const { Organization, Event, Ticket } = models;

const UPCOMING_LIMIT = 20;
const VOLUNTEERING_LIMIT = 10;

async function profile(orgId, { lang = 'en', user = null } = {}) {
  const organization = isUuid(orgId) ? await Organization.findOne({ where: { id: orgId, status: C.ORG_STATUS.ACTIVE } }) : null;
  if (!organization) throw notFound('Organizer');
  const visible = await Event.findAll({ where: { [Op.and]: [...catalog.visibleWhere(), { organizationId: organization.id }] }, attributes: ['id'], raw: true });
  if (!visible.length) throw notFound('Organizer');
  const eventIds = visible.map((e) => e.id);

  const volunteering = require('../volunteering/opportunities.service');
  const [attendees, openOpportunities, opportunities, upcomingEvents] = await Promise.all([
    Ticket.count({ where: { eventId: { [Op.in]: eventIds }, status: { [Op.in]: ACCESS_TICKET_STATUSES } } }),
    volunteering.countOpenForOrganization(organization.id),
    volunteering.listOpen({ user, lang, organizerId: organization.id, limit: VOLUNTEERING_LIMIT }),
    catalog.section({ where: [{ organizationId: organization.id }], limit: UPCOMING_LIMIT, lang, user }),
  ]);

  return {
    ...catalog.organizerCard(organization, lang),
    city: organization.city || null,
    about: pick(organization.about, lang, lang === 'ar' ? 'en' : 'ar').text,
    foundedYear: organization.foundedYear,
    stats: { attendees, volunteerOpportunities: openOpportunities, eventsOrganized: eventIds.length },
    volunteering: opportunities,
    upcomingEvents,
  };
}

module.exports = { profile };

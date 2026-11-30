'use strict';

/**
 * Volunteering (mobile v3 · section 11, screens M-17a…M-17e):
 * VolunteerOpportunity (one call for volunteers of an event), VolunteerRole (role + capacity), VolunteerApplication.
 * Other modules read `VolunteerApplication { eventId, userId, status: 'accepted' }` for the «متطوع» badge — keep those names.
 */
const { Model, Op } = require('sequelize');
const { col, opts } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  class VolunteerOpportunity extends Model {
    static associate(m) {
      VolunteerOpportunity.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
      VolunteerOpportunity.belongsTo(m.Organization, { foreignKey: 'organizationId', as: 'organization' });
      VolunteerOpportunity.hasMany(m.VolunteerRole, { foreignKey: 'opportunityId', as: 'roles' });
      VolunteerOpportunity.hasMany(m.VolunteerApplication, { foreignKey: 'opportunityId', as: 'applications' });
    }
  }
  VolunteerOpportunity.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      /** Copied from the event: the organizer profile and Home list filter on it. */
      organizationId: col.fk(),
      title: col.json({}), // { en, ar }
      description: col.json({}),
      status: col.enum(C.VOLUNTEER_OPPORTUNITY_STATUS, 'draft'),
      /** The volunteers' shift («الجمعة 20 مارس · 8:00 ص إلى 4:00 م»). UTC; shown in the event's timezone. */
      shiftStartsAt: col.dateReq(),
      shiftEndsAt: col.dateReq(),
      /** «آخر موعد للتقديم» — applications are refused after it. */
      applicationDeadline: col.dateReq(),
      /** Empty = use the event's venue summary / city. */
      venueName: col.json({}),
      city: col.str(100),
      /** [{ en, ar }] — «شهادة تطوع · دخول مجاني للفعالية · وجبة» */
      perks: col.json([]),
      /** «تردّ خلال 3 أيام» */
      respondWithinDays: col.int(3),
      /** Volunteer pass (M-17d): «B · المتطوعون» and when to report. */
      gate: col.json({}),
      reportAt: col.date(),
      openedAt: col.date(),
      closedAt: col.date(),
      createdBy: col.fk(true),
      updatedBy: col.fk(true),
    },
    opts(sequelize, 'VolunteerOpportunity', 'volunteer_opportunities', {
      indexes: [
        { fields: ['event_id'], name: 'volunteer_opportunities_event_id' },
        { fields: ['organization_id', 'status'], name: 'volunteer_opportunities_organization_id_status' },
        { fields: ['status', 'application_deadline'], name: 'volunteer_opportunities_status_application_deadline' },
      ],
    }),
  );

  class VolunteerRole extends Model {
    static associate(m) {
      VolunteerRole.belongsTo(m.VolunteerOpportunity, { foreignKey: 'opportunityId', as: 'opportunity' });
    }
    /** Spots still free («6 أماكن متبقية»). */
    get remaining() {
      return Math.max(this.capacity - this.acceptedCount, 0);
    }
  }
  VolunteerRole.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      opportunityId: col.fk(),
      name: col.json({}),
      capacity: col.int(0),
      /** Accepted volunteers holding a spot. Only changed inside a transaction with this row locked. */
      acceptedCount: col.int(0),
      sortOrder: col.int(0),
    },
    opts(sequelize, 'VolunteerRole', 'volunteer_roles', {
      indexes: [{ fields: ['opportunity_id'], name: 'volunteer_roles_opportunity_id' }, { fields: ['event_id'], name: 'volunteer_roles_event_id' }],
    }),
  );

  class VolunteerApplication extends Model {
    static associate(m) {
      VolunteerApplication.belongsTo(m.VolunteerOpportunity, { foreignKey: 'opportunityId', as: 'opportunity' });
      VolunteerApplication.belongsTo(m.VolunteerRole, { foreignKey: 'roleId', as: 'role' });
      VolunteerApplication.belongsTo(m.User, { foreignKey: 'userId', as: 'user' });
      VolunteerApplication.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
    }
  }
  VolunteerApplication.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      opportunityId: col.fk(),
      /** Preferred role; the organizer may assign another one when accepting. */
      roleId: col.fk(),
      userId: col.fk(),
      status: col.enum(C.VOLUNTEER_APPLICATION_STATUS, 'submitted'),
      /** Shared with the organizer by consent (M-17b); scrubbed when the account is deleted. */
      phone: col.str(40),
      motivation: col.str(500),
      consentAt: col.date(),
      reviewedAt: col.date(),
      reviewedBy: col.fk(true),
      decidedAt: col.date(),
      decidedBy: col.fk(true),
      decisionReasonCode: col.str(40),
      decisionMessage: col.str(500),
      cancelledAt: col.date(),
      /** «VOL-8F3A2041» printed under the pass QR; set on acceptance. */
      passCode: col.str(20, { unique: true }),
    },
    opts(sequelize, 'VolunteerApplication', 'volunteer_applications', {
      indexes: [
        { fields: ['event_id', 'user_id', 'status'], name: 'volunteer_applications_event_id_user_id_status' },
        { fields: ['opportunity_id', 'status'], name: 'volunteer_applications_opportunity_id_status' },
        { fields: ['role_id'], name: 'volunteer_applications_role_id' },
        { fields: ['user_id'], name: 'volunteer_applications_user_id' },
        { unique: true, fields: ['opportunity_id', 'user_id'], where: { status: { [Op.ne]: C.VOLUNTEER_APPLICATION_STATUS.CANCELLED } }, name: 'volunteer_applications_one_per_user' },
      ],
    }),
  );

  return { VolunteerOpportunity, VolunteerRole, VolunteerApplication };
}

module.exports = { define };

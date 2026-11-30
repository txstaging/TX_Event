'use strict';

/**
 * Agenda: SessionType, Session, SessionSpeaker, SavedSession (My Agenda), SessionBooking (seat reservations).
 */
const { Model } = require('sequelize');
const { col, opts, cmsColumns } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  class SessionType extends Model {}
  SessionType.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      key: col.strReq(40), // keynote | panel | workshop | talk | competition | office_hours | networking
      name: col.json({}),
      defaultBookingRule: col.enum(C.BOOKING_RULE, 'first_come'),
      color: col.str(20),
    },
    opts(sequelize, 'SessionType', 'session_types', { indexes: [{ unique: true, fields: ['event_id', 'key'] }] }),
  );

  class Session extends Model {
    static associate(m) {
      Session.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
      Session.belongsTo(m.Track, { foreignKey: 'trackId', as: 'track' });
      Session.belongsTo(m.Room, { foreignKey: 'roomId', as: 'room' });
      Session.belongsTo(m.SessionType, { foreignKey: 'sessionTypeId', as: 'sessionType' });
      Session.hasMany(m.SessionSpeaker, { foreignKey: 'sessionId', as: 'speakerLinks' });
    }
  }
  Session.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      trackId: col.fk(true),
      roomId: col.fk(true),
      sessionTypeId: col.fk(true),
      title: col.json({}),
      description: col.json({}),
      startsAt: col.dateReq(),
      endsAt: col.dateReq(),
      /** null = unlimited / open seating. */
      capacity: col.intNull(),
      /** Confirmed seat reservations (kept in sync transactionally with SessionBooking). */
      bookedCount: col.int(0),
      bookingRule: col.enum(C.BOOKING_RULE, 'first_come'),
      /**
       * Entitlement group key (e.g. 'main_stage', 'workshops', 'investor_lounge').
       * Matched by EntitlementRule { subjectType: 'session_group', subjectKey }.
       */
      accessGroup: col.str(60),
      /** Optional explanation shown when access is restricted (AG-005). */
      accessNote: col.json({}),
      language: col.str(10),
      tags: col.json([]),
      cancelledAt: col.date(),
      cancelReason: col.str(300),
      ...cmsColumns(),
      // sessions have a richer lifecycle than other CMS records
      status: col.enum(C.SESSION_STATUS, 'draft'),
    },
    opts(sequelize, 'Session', 'sessions', {
      indexes: [{ fields: ['event_id', 'starts_at'] }, { fields: ['room_id', 'starts_at'] }, { fields: ['track_id'] }, { fields: ['event_id', 'status'] }],
    }),
  );

  class SessionSpeaker extends Model {
    static associate(m) {
      SessionSpeaker.belongsTo(m.Session, { foreignKey: 'sessionId', as: 'session' });
      SessionSpeaker.belongsTo(m.Speaker, { foreignKey: 'speakerId', as: 'speaker' });
    }
  }
  SessionSpeaker.init(
    {
      id: col.pk(),
      sessionId: col.fk(),
      speakerId: col.fk(),
      role: col.enum(C.SESSION_SPEAKER_ROLE, 'speaker'),
      sortOrder: col.int(0),
    },
    opts(sequelize, 'SessionSpeaker', 'session_speakers', { indexes: [{ unique: true, fields: ['session_id', 'speaker_id'] }, { fields: ['speaker_id'] }] }),
  );

  /** My Agenda bookmark (AG-003). */
  class SavedSession extends Model {
    static associate(m) {
      SavedSession.belongsTo(m.Session, { foreignKey: 'sessionId', as: 'session' });
    }
  }
  SavedSession.init(
    { id: col.pk(), userId: col.fk(), eventId: col.fk(), sessionId: col.fk() },
    opts(sequelize, 'SavedSession', 'saved_sessions', { indexes: [{ unique: true, fields: ['user_id', 'session_id'] }, { fields: ['event_id', 'user_id'] }] }),
  );

  /** Seat reservation in a limited-capacity session (AG-007, UAT-05). */
  class SessionBooking extends Model {
    static associate(m) {
      SessionBooking.belongsTo(m.Session, { foreignKey: 'sessionId', as: 'session' });
    }
  }
  SessionBooking.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      sessionId: col.fk(),
      userId: col.fk(),
      status: col.enum({ confirmed: 'confirmed', waitlisted: 'waitlisted', cancelled: 'cancelled' }, 'confirmed'),
      waitlistPosition: col.intNull(),
    },
    opts(sequelize, 'SessionBooking', 'session_bookings', { indexes: [{ unique: true, fields: ['session_id', 'user_id'] }, { fields: ['event_id', 'user_id'] }] }),
  );

  return { SessionType, Session, SessionSpeaker, SavedSession, SessionBooking };
}

module.exports = { define };

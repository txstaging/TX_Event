'use strict';

/**
 * Interests — the platform-wide catalogue of fields people and events belong to
 * (mobile M-03c «ما الذي يهمك؟», M-14h, Home «استكشف حسب اهتمامك», M-08d).
 * Interest (catalogue) · UserInterest (what a person picked) · EventInterest (what an event is about).
 * Communities link to interests from the community module.
 */
const { Model } = require('sequelize');
const { col, opts } = require('../../shared/modelHelpers');

function define(sequelize) {
  class Interest extends Model {
    static associate(m) {
      Interest.belongsToMany(m.User, { through: m.UserInterest, foreignKey: 'interestId', otherKey: 'userId', as: 'users' });
      Interest.belongsToMany(m.Event, { through: m.EventInterest, foreignKey: 'interestId', otherKey: 'eventId', as: 'events' });
    }
  }
  Interest.init(
    {
      id: col.pk(),
      key: col.strReq(60, { unique: true }), // "entrepreneurship"
      name: col.json({}), // { en, ar }
      icon: col.str(60),
      imageUrl: col.str(500),
      sortOrder: col.int(0),
      active: col.bool(true),
    },
    opts(sequelize, 'Interest', 'interests'),
  );

  class UserInterest extends Model {
    static associate(m) {
      UserInterest.belongsTo(m.User, { foreignKey: 'userId', as: 'user' });
      UserInterest.belongsTo(m.Interest, { foreignKey: 'interestId', as: 'interest' });
      m.User.belongsToMany(m.Interest, { through: UserInterest, foreignKey: 'userId', otherKey: 'interestId', as: 'interests' });
    }
  }
  UserInterest.init(
    { id: col.pk(), userId: col.fk(), interestId: col.fk() },
    opts(sequelize, 'UserInterest', 'user_interests', { indexes: [{ unique: true, fields: ['user_id', 'interest_id'] }, { fields: ['interest_id'] }] }),
  );

  class EventInterest extends Model {
    static associate(m) {
      EventInterest.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
      EventInterest.belongsTo(m.Interest, { foreignKey: 'interestId', as: 'interest' });
      m.Event.belongsToMany(m.Interest, { through: EventInterest, foreignKey: 'eventId', otherKey: 'interestId', as: 'interests' });
    }
  }
  EventInterest.init(
    { id: col.pk(), eventId: col.fk(), interestId: col.fk() },
    opts(sequelize, 'EventInterest', 'event_interests', { indexes: [{ unique: true, fields: ['event_id', 'interest_id'] }, { fields: ['interest_id'] }] }),
  );

  return { Interest, UserInterest, EventInterest };
}

module.exports = { define };

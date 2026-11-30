'use strict';

/**
 * UserIdentity — an Apple / Google account linked to a user (mobile M-02 social sign-in).
 * Looked up by (provider, subject); the e-mail is only a snapshot of what the provider reported.
 */
const { Model } = require('sequelize');
const { col, opts } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  class UserIdentity extends Model {
    static associate(m) {
      UserIdentity.belongsTo(m.User, { foreignKey: 'userId', as: 'user' });
    }
  }
  UserIdentity.init(
    {
      id: col.pk(),
      userId: col.fk(),
      provider: col.enum(C.SOCIAL_PROVIDER),
      subject: col.strReq(255),
      email: col.str(255),
      lastLoginAt: col.date(),
    },
    opts(sequelize, 'UserIdentity', 'user_identities', { indexes: [{ unique: true, fields: ['provider', 'subject'] }, { fields: ['user_id'] }] }),
  );

  return { UserIdentity };
}

module.exports = { define };

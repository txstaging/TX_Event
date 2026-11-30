'use strict';

/**
 * Directory: Speaker (also mentors, investors, jury), Partner (sponsors / exhibitors), Booth, PartnerContact.
 */
const { Model } = require('sequelize');
const { col, opts, cmsColumns } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  class Speaker extends Model {
    static associate(m) {
      Speaker.hasMany(m.SessionSpeaker, { foreignKey: 'speakerId', as: 'sessionLinks' });
      Speaker.belongsTo(m.User, { foreignKey: 'userId', as: 'user', constraints: false });
    }
  }
  Speaker.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      /** Optional link to an account so a speaker/mentor can update their own approved content. */
      userId: col.fk(true),
      fullName: col.json({}),
      title: col.json({}), // job title
      company: col.str(160),
      role: col.enum(C.SPEAKER_ROLE, 'speaker'),
      bio: col.json({}),
      photoUrl: col.str(500),
      email: col.str(255), // private: never exposed to attendees
      linkedinUrl: col.str(500),
      websiteUrl: col.str(500),
      importBatchId: col.str(64),
      ...cmsColumns(),
    },
    opts(sequelize, 'Speaker', 'speakers', { indexes: [{ fields: ['event_id', 'status'] }, { fields: ['event_id', 'email'] }] }),
  );

  class Booth extends Model {}
  Booth.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      code: col.strReq(20), // "B-12"
      zoneId: col.fk(true),
      locationNote: col.json({}),
    },
    opts(sequelize, 'Booth', 'booths', { indexes: [{ unique: true, fields: ['event_id', 'code'] }] }),
  );

  class Partner extends Model {
    static associate(m) {
      Partner.belongsTo(m.Booth, { foreignKey: 'boothId', as: 'booth' });
      Partner.hasMany(m.PartnerContact, { foreignKey: 'partnerId', as: 'contacts' });
    }
  }
  Partner.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      kind: col.enum(C.PARTNER_KIND, 'exhibitor'),
      name: col.json({}),
      category: col.str(80), // "AI & Data", "Logistics", "Climate tech"
      tier: col.str(40), // "Gold" (sponsors)
      boothId: col.fk(true),
      websiteUrl: col.str(500),
      description: col.json({}),
      logoUrl: col.str(500),
      importBatchId: col.str(64),
      ...cmsColumns(),
    },
    opts(sequelize, 'Partner', 'partners', { indexes: [{ fields: ['event_id', 'status'] }, { fields: ['event_id', 'kind'] }] }),
  );

  /** Partner users: EX-002 — they only ever see their own organization inside assigned events. */
  class PartnerContact extends Model {
    static associate(m) {
      PartnerContact.belongsTo(m.Partner, { foreignKey: 'partnerId', as: 'partner' });
      PartnerContact.belongsTo(m.User, { foreignKey: 'userId', as: 'user', constraints: false });
    }
  }
  PartnerContact.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      partnerId: col.fk(),
      userId: col.fk(true),
      name: col.strReq(160),
      email: col.strReq(255),
      access: col.enum({ admin: 'admin', representative: 'representative' }, 'representative'),
    },
    opts(sequelize, 'PartnerContact', 'partner_contacts', { indexes: [{ fields: ['partner_id'] }, { fields: ['event_id', 'user_id'] }] }),
  );

  return { Speaker, Booth, Partner, PartnerContact };
}

module.exports = { define };

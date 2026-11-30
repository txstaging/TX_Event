'use strict';

/**
 * Event & CMS core: Event, EventVersion, Venue, VenueZone, Room, Track, ContentRevision, FaqItem, CmsPage.
 * Localised text columns are JSONB `{ en, ar }` (see shared/i18n.js).
 */
const { Model } = require('sequelize');
const { col, opts, cmsColumns } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  class Event extends Model {
    static associate(m) {
      Event.belongsTo(m.Organization, { foreignKey: 'organizationId', as: 'organization' });
      Event.hasMany(m.Venue, { foreignKey: 'eventId', as: 'venues' });
      Event.hasMany(m.Track, { foreignKey: 'eventId', as: 'tracks' });
      Event.hasMany(m.EventVersion, { foreignKey: 'eventId', as: 'versions' });
    }
  }
  Event.init(
    {
      id: col.pk(),
      organizationId: col.fk(),
      slug: col.strReq(120, { unique: true }),
      name: col.json({}), // { en, ar }
      shortDescription: col.json({}),
      description: col.json({}),
      goals: col.json({ en: [], ar: [] }), // "Event goals" on mobile MA-07
      type: col.enum(C.EVENT_TYPE, 'conference'),
      status: col.enum(C.EVENT_STATUS, 'draft'),
      /** Always UTC; `timezone` is the IANA zone used when presenting times (SRS §9.3). */
      startsAt: col.dateReq(),
      endsAt: col.dateReq(),
      timezone: col.strReq(60, { defaultValue: 'Africa/Cairo' }),
      defaultLanguage: col.enum({ en: 'en', ar: 'ar' }, 'en'),
      fallbackLanguage: col.enum({ en: 'en', ar: 'ar' }, 'ar'),
      currency: col.strReq(3, { defaultValue: 'EGP' }),
      city: col.str(100),
      country: col.str(2),
      /** Short venue label for lists, e.g. "CICC · Cairo" */
      venueSummary: col.str(200),
      /** Total registrations allowed ("2,480 / 3,000"). null = unlimited. */
      registrationCapacity: col.intNull(),
      coverImageUrl: col.str(500),
      logoUrl: col.str(500),
      appIconUrl: col.str(500),
      brand: col.json({}), // { primaryColor, ... }
      legalNotices: col.json({}), // { terms: {en,ar}, privacy: {en,ar}, refund: {en,ar} }
      /** Draft working copy version (increments on each edit). */
      version: col.int(1),
      publishedVersion: col.intNull(),
      publishedAt: col.date(),
      publishedBy: col.fk(true),
      /** Platform admin "Hide event" (PA-02a): organization keeps data, attendees cannot see it. */
      hiddenByPlatform: col.bool(false),
      /** Re-entry rule enforced by check-in: 'single' | 'multiple' (per pass type can override). */
      reEntryPolicy: col.strReq(20, { defaultValue: 'single' }),
      settings: col.json({}),
      createdBy: col.fk(true),
      updatedBy: col.fk(true),
      deletedAt: col.date(),
    },
    opts(sequelize, 'Event', 'events', {
      paranoid: true,
      indexes: [{ fields: ['organization_id'] }, { fields: ['status'] }, { fields: ['starts_at'] }, { fields: ['city'] }],
    }),
  );

  /** Event version history (PL-005). `snapshot` holds the event fields at that version. */
  class EventVersion extends Model {
    static associate(m) {
      EventVersion.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
    }
  }
  EventVersion.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      version: col.int(1),
      state: col.enum({ draft: 'draft', published: 'published' }, 'draft'),
      snapshot: col.json({}),
      note: col.str(300),
      editedBy: col.fk(true),
      publishedBy: col.fk(true),
    },
    opts(sequelize, 'EventVersion', 'event_versions', { updatedAt: false, indexes: [{ unique: true, fields: ['event_id', 'version'] }] }),
  );

  class Venue extends Model {
    static associate(m) {
      Venue.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
      Venue.hasMany(m.VenueZone, { foreignKey: 'venueId', as: 'zones' });
      Venue.hasMany(m.Room, { foreignKey: 'venueId', as: 'rooms' });
    }
  }
  Venue.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      name: col.json({}),
      city: col.str(100),
      address: col.json({}),
      latitude: col.str(32),
      longitude: col.str(32),
      floors: col.int(1),
      mapUrl: col.str(500),
      accessibilityNotes: col.json({}), // EV-008 accessible text alternatives
      /** Entrance gates drawn on the venue map (M-11f): [{ code: "A", name: { en, ar }, floorLabel }] */
      gates: col.json([]),
      sortOrder: col.int(0),
      ...cmsColumns(),
    },
    opts(sequelize, 'Venue', 'venues', { indexes: [{ fields: ['event_id'] }] }),
  );

  class VenueZone extends Model {
    static associate(m) {
      VenueZone.belongsTo(m.Venue, { foreignKey: 'venueId', as: 'venue' });
      VenueZone.hasMany(m.Room, { foreignKey: 'zoneId', as: 'rooms' });
    }
  }
  VenueZone.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      venueId: col.fk(),
      code: col.strReq(20), // "Z1"
      name: col.json({}),
      floor: col.str(40), // "Ground" / "Level 1"
      sortOrder: col.int(0),
    },
    opts(sequelize, 'VenueZone', 'venue_zones', { indexes: [{ fields: ['event_id'] }, { unique: true, fields: ['venue_id', 'code'] }] }),
  );

  class Room extends Model {
    static associate(m) {
      Room.belongsTo(m.Venue, { foreignKey: 'venueId', as: 'venue' });
      Room.belongsTo(m.VenueZone, { foreignKey: 'zoneId', as: 'zone' });
    }
  }
  Room.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      venueId: col.fk(),
      zoneId: col.fk(true),
      name: col.json({}),
      capacity: col.intNull(),
      floorLabel: col.str(40),
      /** Walking time to this room per venue gate code (M-11f «3 دقائق سيرًا من البوابة A»): { "A": 3, "B": 6 } */
      walkingMinutesFromGate: col.json({}),
      sortOrder: col.int(0),
    },
    opts(sequelize, 'Room', 'rooms', { indexes: [{ fields: ['event_id'] }, { fields: ['zone_id'] }] }),
  );

  class Track extends Model {}
  Track.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      name: col.json({}),
      color: col.str(20),
      sortOrder: col.int(0),
    },
    opts(sequelize, 'Track', 'tracks', { indexes: [{ fields: ['event_id'] }] }),
  );

  /** Generic revision store for CMS records and forms (EV-006 / PL-005 / rights-change history). */
  class ContentRevision extends Model {}
  ContentRevision.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      entityType: col.strReq(60), // speaker | partner | faq | page | session | pass_type | registration_form …
      entityId: col.strReq(64),
      version: col.int(1),
      action: col.strReq(30, { defaultValue: 'updated' }), // created | updated | published | unpublished | deleted
      snapshot: col.json({}),
      note: col.str(300),
      editedBy: col.fk(true),
    },
    opts(sequelize, 'ContentRevision', 'content_revisions', { updatedAt: false, indexes: [{ fields: ['event_id', 'entity_type', 'entity_id'] }] }),
  );

  class FaqItem extends Model {}
  FaqItem.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      question: col.json({}),
      answer: col.json({}),
      category: col.str(60),
      lastVerifiedAt: col.date(),
      sortOrder: col.int(0),
      ...cmsColumns(),
    },
    opts(sequelize, 'FaqItem', 'faq_items', { indexes: [{ fields: ['event_id', 'status'] }] }),
  );

  class CmsPage extends Model {}
  CmsPage.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      slug: col.strReq(120),
      kind: col.strReq(30, { defaultValue: 'practical_info' }), // practical_info | legal | general
      title: col.json({}),
      body: col.json({}),
      lastVerifiedAt: col.date(),
      sortOrder: col.int(0),
      ...cmsColumns(),
    },
    opts(sequelize, 'CmsPage', 'cms_pages', { indexes: [{ unique: true, fields: ['event_id', 'slug'] }] }),
  );

  return { Event, EventVersion, Venue, VenueZone, Room, Track, ContentRevision, FaqItem, CmsPage };
}

module.exports = { define };

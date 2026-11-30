'use strict';

/**
 * Identity & tenancy: Organization (tenant), User, RoleAssignment (event-scoped roles),
 * RefreshToken (session), OtpCode, OneTimeToken, ConsentRecord, PushToken.
 */
const { Model } = require('sequelize');
const { col, opts, DataTypes } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  class Organization extends Model {
    static associate(m) {
      Organization.hasMany(m.User, { foreignKey: 'organizationId', as: 'users' });
      Organization.hasMany(m.Event, { foreignKey: 'organizationId', as: 'events' });
      Organization.hasMany(m.RoleAssignment, { foreignKey: 'organizationId', as: 'roleAssignments' });
    }
  }
  Organization.init(
    {
      id: col.pk(),
      name: col.strReq(160),
      nameAr: col.str(160),
      slug: col.strReq(80, { unique: true }),
      status: col.enum(C.ORG_STATUS, 'active'),
      /** Defaults copied into new events (ST-01): { language, fallbackLanguage, timezone, currency, brand, legalNotices } */
      defaults: col.json({}),
      // ── Public organizer profile shown in the mobile app (M-08e) ──
      about: col.json({}), // { en, ar }
      logoUrl: col.str(500),
      city: col.str(100),
      /** «جهة منظّمة موثّقة» — set by the platform admin only. */
      verified: col.bool(false),
      foundedYear: col.intNull(),
      createdBy: col.fk(true),
    },
    opts(sequelize, 'Organization', 'organizations'),
  );

  class User extends Model {
    static associate(m) {
      User.belongsTo(m.Organization, { foreignKey: 'organizationId', as: 'organization' });
      User.hasMany(m.RoleAssignment, { foreignKey: 'userId', as: 'roleAssignments' });
      User.hasMany(m.RefreshToken, { foreignKey: 'userId', as: 'sessions' });
    }
    /** Never serialise secrets. */
    toJSON() {
      const v = { ...this.get() };
      delete v.passwordHash;
      return v;
    }
  }
  User.init(
    {
      id: col.pk(),
      email: col.strReq(255, { unique: true, set(v) { this.setDataValue('email', String(v).trim().toLowerCase()); } }),
      passwordHash: col.str(100),
      fullName: col.strReq(160),
      phone: col.str(40),
      headline: col.str(160), // "Startup founder" on the mobile Account screen
      avatarUrl: col.str(500),
      preferredLanguage: col.enum({ en: 'en', ar: 'ar' }, 'en'),
      status: col.enum(C.USER_STATUS, 'active'),
      isPlatformAdmin: col.bool(false),
      /** Staff accounts belong to one organization; attendees and platform admins have null. */
      organizationId: col.fk(true),
      mustChangePassword: col.bool(false),
      emailVerifiedAt: col.date(),
      lastLoginAt: col.date(),
      failedLoginCount: col.int(0),
      lockedUntil: col.date(),
      disabledAt: col.date(),
      disabledBy: col.fk(true),
      createdBy: col.fk(true),
      deletionRequestedAt: col.date(), // RG-005
      // ── Mobile app v3 profile (M-03a/b, M-14b). `fullName` stays the display name; `headline` is the job title. ──
      firstName: col.str(80),
      lastName: col.str(80),
      company: col.str(160),
      bio: col.str(160),
      /** Master switch «أظهرني في قوائم الحضور» (M-14c). Per event it also needs the `attendee_list` consent. */
      attendeeListVisible: col.bool(true),
      onboardingCompletedAt: col.date(),
      /** { event_reminders, organizer_changes, community_replies, group_messages, weekly_news, recommended_events } — a missing key means on (M-14d) */
      notificationPrefs: col.json({}),
      /** Set when the person deletes the account (M-14f); the row is anonymised, never reused. */
      deletedAt: col.date(),
    },
    opts(sequelize, 'User', 'users', { indexes: [{ fields: ['organization_id'] }, { fields: ['status'] }] }),
  );

  class RoleAssignment extends Model {
    static associate(m) {
      RoleAssignment.belongsTo(m.User, { foreignKey: 'userId', as: 'user' });
      RoleAssignment.belongsTo(m.Organization, { foreignKey: 'organizationId', as: 'organization' });
      RoleAssignment.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
    }
  }
  RoleAssignment.init(
    {
      id: col.pk(),
      userId: col.fk(),
      organizationId: col.fk(),
      /** null = organization-wide (owners). Otherwise the role applies to this event only (PL-003). */
      eventId: col.fk(true),
      role: col.enum(C.ROLE),
      /** Extra permissions: supervisor, emergency_publishing, finance_access, content_create */
      permissions: col.json([]),
      /** Gate staff: limits to zones (VenueZone ids). Empty = any assigned device zone. */
      scope: col.json({}),
      createdBy: col.fk(true),
    },
    opts(sequelize, 'RoleAssignment', 'role_assignments', {
      indexes: [{ fields: ['user_id'] }, { fields: ['event_id'] }, { fields: ['organization_id'] }, { unique: true, fields: ['user_id', 'organization_id', 'event_id', 'role'], name: 'role_assignments_unique_scope' }],
    }),
  );

  /** A refresh token = one login session. Rotated on every refresh; `familyId` groups a rotation chain. */
  class RefreshToken extends Model {
    static associate(m) {
      RefreshToken.belongsTo(m.User, { foreignKey: 'userId', as: 'user' });
    }
  }
  RefreshToken.init(
    {
      id: col.pk(),
      userId: col.fk(),
      familyId: col.fk(),
      tokenHash: col.strReq(64),
      audience: col.enum({ staff: 'staff', attendee: 'attendee' }, 'attendee'),
      expiresAt: col.dateReq(),
      revokedAt: col.date(),
      revokedReason: col.str(60),
      replacedById: col.fk(true),
      lastUsedAt: col.date(),
      userAgent: col.str(300),
      ip: col.str(64),
      deviceLabel: col.str(120),
    },
    opts(sequelize, 'RefreshToken', 'refresh_tokens', { indexes: [{ fields: ['user_id'] }, { fields: ['family_id'] }] }),
  );

  class OtpCode extends Model {}
  OtpCode.init(
    {
      id: col.pk(),
      email: col.strReq(255),
      codeHash: col.strReq(64),
      purpose: col.enum(C.OTP_PURPOSE, 'login'),
      expiresAt: col.dateReq(),
      attempts: col.int(0),
      consumedAt: col.date(),
      ip: col.str(64),
    },
    opts(sequelize, 'OtpCode', 'otp_codes', { indexes: [{ fields: ['email', 'purpose'] }] }),
  );

  /** Password-reset and invitation (first sign-in) tokens. Only the SHA-256 hash is stored. */
  class OneTimeToken extends Model {}
  OneTimeToken.init(
    {
      id: col.pk(),
      userId: col.fk(),
      purpose: col.enum(C.TOKEN_PURPOSE),
      tokenHash: col.strReq(64, { unique: true }),
      expiresAt: col.dateReq(),
      usedAt: col.date(),
    },
    opts(sequelize, 'OneTimeToken', 'one_time_tokens', { indexes: [{ fields: ['user_id'] }] }),
  );

  /** Append-only consent history (RG-006). Exactly one row per (user, event, purpose) has `isCurrent = true`. */
  class ConsentRecord extends Model {
    static associate(m) {
      ConsentRecord.belongsTo(m.User, { foreignKey: 'userId', as: 'user' });
      ConsentRecord.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
    }
  }
  ConsentRecord.init(
    {
      id: col.pk(),
      userId: col.fk(),
      eventId: col.fk(),
      purpose: col.enum(C.CONSENT_PURPOSE),
      granted: col.bool(false),
      isCurrent: col.bool(true),
      source: col.str(60), // registration_form | mobile_app | web | admin
      purposeText: col.text(),
      formVersion: col.intNull(),
      ip: col.str(64),
    },
    opts(sequelize, 'ConsentRecord', 'consent_records', {
      indexes: [
        { fields: ['user_id', 'event_id', 'purpose'] },
        { unique: true, fields: ['user_id', 'event_id', 'purpose'], where: { is_current: true }, name: 'consent_records_one_current' },
      ],
    }),
  );

  class PushToken extends Model {}
  PushToken.init(
    {
      id: col.pk(),
      userId: col.fk(),
      platform: col.enum({ ios: 'ios', android: 'android', web: 'web' }, 'android'),
      token: col.strReq(500, { unique: true }),
      locale: col.str(8),
      lastSeenAt: col.date({ defaultValue: DataTypes.NOW }),
      revokedAt: col.date(),
    },
    opts(sequelize, 'PushToken', 'push_tokens', { indexes: [{ fields: ['user_id'] }] }),
  );

  return { Organization, User, RoleAssignment, RefreshToken, OtpCode, OneTimeToken, ConsentRecord, PushToken };
}

module.exports = { define };

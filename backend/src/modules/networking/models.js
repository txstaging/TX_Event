'use strict';

/**
 * Networking & AI matchmaking: ProfessionalProfile, AvailabilitySlot, Recommendation, BlockRelation,
 * MeetingResource, Meeting, MeetingFeedback, MatchingPolicy.
 * Networking / AI-ranking opt-in lives in identity.ConsentRecord (purposes `networking`, `ai_matchmaking`).
 */
const { Model } = require('sequelize');
const { col, opts } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  class ProfessionalProfile extends Model {
    static associate(m) {
      ProfessionalProfile.belongsTo(m.User, { foreignKey: 'userId', as: 'user' });
    }
  }
  ProfessionalProfile.init(
    {
      id: col.pk(),
      userId: col.fk(),
      eventId: col.fk(),
      displayName: col.str(160),
      company: col.str(160),
      jobTitle: col.str(160),
      /** founder | investor | mentor | buyer | supplier | other */
      networkingRole: col.str(40),
      bio: col.text(),
      sectors: col.json([]),
      goals: col.json([]), // e.g. 'raise_funding', 'find_investors', 'hire', 'find_customers'
      interests: col.json([]),
      stage: col.str(40), // seed | series_a | …
      geography: col.str(80),
      languages: col.json([]),
      visibility: col.enum(C.PROFILE_VISIBILITY, 'visible'),
      /** Only fields the attendee explicitly shares are ever returned to others (AIM-011). */
      sharedContact: col.json({ email: false, phone: false }),
      photoUrl: col.str(500),
    },
    opts(sequelize, 'ProfessionalProfile', 'professional_profiles', { indexes: [{ unique: true, fields: ['user_id', 'event_id'] }, { fields: ['event_id', 'visibility'] }] }),
  );

  class AvailabilitySlot extends Model {}
  AvailabilitySlot.init(
    { id: col.pk(), userId: col.fk(), eventId: col.fk(), startsAt: col.dateReq(), endsAt: col.dateReq() },
    opts(sequelize, 'AvailabilitySlot', 'availability_slots', { indexes: [{ fields: ['event_id', 'user_id', 'starts_at'] }] }),
  );

  class Recommendation extends Model {
    static associate(m) {
      Recommendation.belongsTo(m.User, { foreignKey: 'candidateUserId', as: 'candidate' });
    }
  }
  Recommendation.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      userId: col.fk(),
      candidateUserId: col.fk(),
      /** 0–100 interpretable relevance score (SRS §7.3). */
      score: col.int(0),
      /** [{ category, label: {en,ar} }] — at least one (AIM-006). */
      reasons: col.json([]),
      status: col.enum(C.RECOMMENDATION_STATUS, 'shown'),
      computedAt: col.dateReq({ defaultValue: require('sequelize').DataTypes.NOW }),
      /** Set when profile/consent/block/meeting state changes (AIM-008); next read recomputes. */
      stale: col.bool(false),
    },
    opts(sequelize, 'Recommendation', 'recommendations', { indexes: [{ unique: true, fields: ['event_id', 'user_id', 'candidate_user_id'] }, { fields: ['event_id', 'user_id', 'score'] }] }),
  );

  class BlockRelation extends Model {}
  BlockRelation.init(
    { id: col.pk(), blockerId: col.fk(), blockedId: col.fk(), eventId: col.fk(true), reason: col.str(200) },
    opts(sequelize, 'BlockRelation', 'block_relations', { indexes: [{ unique: true, fields: ['blocker_id', 'blocked_id'] }, { fields: ['blocked_id'] }] }),
  );

  /** Bookable meeting table/room (NW-004, NW-009). */
  class MeetingResource extends Model {}
  MeetingResource.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      name: col.strReq(120),
      kind: col.strReq(20, { defaultValue: 'table' }), // table | room | online
      capacity: col.int(2),
      /** Working hours per event day, e.g. [{ day: 1, from: '09:00', to: '17:00' }] — local to the event timezone. */
      workingHours: col.json([]),
      active: col.bool(true),
    },
    opts(sequelize, 'MeetingResource', 'meeting_resources', { indexes: [{ fields: ['event_id'] }] }),
  );

  class Meeting extends Model {
    static associate(m) {
      Meeting.belongsTo(m.User, { foreignKey: 'requesterId', as: 'requester' });
      Meeting.belongsTo(m.User, { foreignKey: 'recipientId', as: 'recipient' });
      Meeting.belongsTo(m.MeetingResource, { foreignKey: 'resourceId', as: 'resource' });
    }
  }
  Meeting.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      requesterId: col.fk(),
      recipientId: col.fk(),
      status: col.enum(C.MEETING_STATUS, 'requested'),
      meetingType: col.str(60),
      startsAt: col.dateReq(),
      endsAt: col.dateReq(),
      resourceId: col.fk(true),
      locationText: col.str(200),
      linkUrl: col.str(500),
      message: col.str(500),
      /** manual | ai_match */
      source: col.strReq(20, { defaultValue: 'manual' }),
      matchCategory: col.str(40),
      respondedAt: col.date(),
      cancelledBy: col.fk(true),
      reminderSentAt: col.date(),
    },
    opts(sequelize, 'Meeting', 'meetings', { indexes: [{ fields: ['event_id', 'status'] }, { fields: ['requester_id', 'starts_at'] }, { fields: ['recipient_id', 'starts_at'] }, { fields: ['resource_id', 'starts_at'] }] }),
  );

  class MeetingFeedback extends Model {}
  MeetingFeedback.init(
    { id: col.pk(), meetingId: col.fk(), userId: col.fk(), rating: col.intNull(), attended: col.bool(true), note: col.str(500) },
    opts(sequelize, 'MeetingFeedback', 'meeting_feedback', { indexes: [{ unique: true, fields: ['meeting_id', 'user_id'] }] }),
  );

  /** Organizer-configurable matching policy (AIM-010, screens AIM-01/AIM-02). */
  class MatchingPolicy extends Model {}
  MatchingPolicy.init(
    {
      id: col.pk(),
      eventId: { ...col.fk(), unique: true },
      enabled: col.bool(true),
      sparseProfileFallback: col.bool(true),
      /** [{ passTypeId, discoverable, canRequestMeetings, canBeSuggested }] */
      eligibility: col.json([]),
      meetingTypes: col.json([]),
      /** Draft defaults from SRS §7.3 — must total 100. */
      weights: col.json({ objectives: 25, roles: 25, interests: 20, sector: 15, stage: 10, language: 5 }),
      diversity: col.json({ maxSameReasonShare: 0.6, recencyBoostHours: 24 }),
      updatedBy: col.fk(true),
    },
    opts(sequelize, 'MatchingPolicy', 'matching_policies'),
  );

  return { ProfessionalProfile, AvailabilitySlot, Recommendation, BlockRelation, MeetingResource, Meeting, MeetingFeedback, MatchingPolicy };
}

module.exports = { define };

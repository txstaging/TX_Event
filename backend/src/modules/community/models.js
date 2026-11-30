'use strict';

/**
 * Community (mobile section 07 «المجتمع», M-12a…h) and event groups (M-11i posts, M-11j chat).
 *
 *   Community          kind `event` (one per event, created lazily, joined by booking) | `tx` (platform team, public)
 *   CommunityMember    membership + read marker (lastReadAt → unreadCount) + presence (lastSeenAt → «38 متصلًا الآن»)
 *   CommunityInterest  what a TX community is about («يطابق 3 من اهتماماتك»)
 *   CommunityPost / CommunityComment / CommunityLike   the «المنشورات» tab
 *   CommunityMessage   the one public group chat («المحادثة») — there are no private messages anywhere
 *   CommunityReport    M-12h; reviewed by the platform team
 *
 * Posts, comments and messages are never removed physically: `status` goes to `deleted` (author) or `hidden`
 * (moderation, organizer, account deletion) and the row disappears for everyone.
 */
const { Model } = require('sequelize');
const { col, opts } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

/** Moderation columns shared by posts, comments and messages. */
const moderation = () => ({
  status: col.enum(C.COMMUNITY_CONTENT_STATUS, C.COMMUNITY_CONTENT_STATUS.VISIBLE),
  hiddenAt: col.date(),
  hiddenBy: col.fk(true),
  /** moderation | organizer | account_deleted */
  hiddenReason: col.str(40),
});

function define(sequelize) {
  class Community extends Model {
    static associate(m) {
      Community.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
      Community.hasMany(m.CommunityMember, { foreignKey: 'communityId', as: 'members' });
      Community.hasMany(m.CommunityPost, { foreignKey: 'communityId', as: 'posts' });
      Community.hasMany(m.CommunityInterest, { foreignKey: 'communityId', as: 'interestLinks' });
      Community.belongsToMany(m.Interest, { through: m.CommunityInterest, foreignKey: 'communityId', otherKey: 'interestId', as: 'interests' });
    }
  }
  Community.init(
    {
      id: col.pk(),
      kind: col.enum(C.COMMUNITY_KIND),
      /** Set for `kind = event` only (unique). */
      eventId: col.fk(true),
      name: col.json({}), // { en, ar } — event groups show the live event name instead
      tagline: col.json({}), // short line on the Discover card: «للمنظمين ومديري الفعاليات»
      description: col.json({}),
      rules: col.json([]), // [{ en, ar }]
      imageUrl: col.str(500),
      /** «من فريق TX» badge. */
      official: col.bool(false),
      featured: col.bool(false),
      status: col.enum(C.COMMUNITY_STATUS, C.COMMUNITY_STATUS.ACTIVE),
      memberCount: col.int(0),
      postCount: col.int(0),
      createdBy: col.fk(true),
    },
    opts(sequelize, 'Community', 'communities', { indexes: [{ unique: true, fields: ['event_id'] }, { fields: ['kind', 'status'] }] }),
  );

  class CommunityMember extends Model {
    static associate(m) {
      CommunityMember.belongsTo(m.Community, { foreignKey: 'communityId', as: 'community' });
      CommunityMember.belongsTo(m.User, { foreignKey: 'userId', as: 'user' });
    }
  }
  CommunityMember.init(
    {
      id: col.pk(),
      communityId: col.fk(),
      userId: col.fk(),
      role: col.enum(C.COMMUNITY_MEMBER_ROLE, C.COMMUNITY_MEMBER_ROLE.MEMBER),
      /** Everything by other people newer than this is unread (null = since joining). */
      lastReadAt: col.date(),
      /** Touched by every community call; «متصل الآن» = within the last 5 minutes. */
      lastSeenAt: col.date(),
    },
    opts(sequelize, 'CommunityMember', 'community_members', {
      indexes: [{ unique: true, fields: ['community_id', 'user_id'] }, { fields: ['user_id'] }, { fields: ['community_id', 'last_seen_at'] }],
    }),
  );

  class CommunityInterest extends Model {
    static associate(m) {
      CommunityInterest.belongsTo(m.Community, { foreignKey: 'communityId', as: 'community' });
      CommunityInterest.belongsTo(m.Interest, { foreignKey: 'interestId', as: 'interest' });
    }
  }
  CommunityInterest.init(
    { id: col.pk(), communityId: col.fk(), interestId: col.fk() },
    opts(sequelize, 'CommunityInterest', 'community_interests', { indexes: [{ unique: true, fields: ['community_id', 'interest_id'] }, { fields: ['interest_id'] }] }),
  );

  class CommunityPost extends Model {
    static associate(m) {
      CommunityPost.belongsTo(m.Community, { foreignKey: 'communityId', as: 'community' });
      CommunityPost.belongsTo(m.User, { foreignKey: 'userId', as: 'author' });
      CommunityPost.belongsTo(m.Event, { foreignKey: 'linkedEventId', as: 'linkedEvent' });
      CommunityPost.hasMany(m.CommunityComment, { foreignKey: 'postId', as: 'comments' });
    }
  }
  CommunityPost.init(
    {
      id: col.pk(),
      communityId: col.fk(),
      userId: col.fk(),
      type: col.enum(C.COMMUNITY_POST_TYPE, C.COMMUNITY_POST_TYPE.POST),
      body: col.text({ allowNull: false }),
      imageUrl: col.str(500),
      linkedEventId: col.fk(true),
      pinned: col.bool(false),
      /** Written from the organizer console («مثبّت · من المنظّم») — the author shown to attendees is the organizer. */
      fromOrganizer: col.bool(false),
      likeCount: col.int(0),
      commentCount: col.int(0),
      ...moderation(),
    },
    opts(sequelize, 'CommunityPost', 'community_posts', { indexes: [{ fields: ['community_id', 'status', 'created_at'] }, { fields: ['user_id'] }] }),
  );

  class CommunityComment extends Model {
    static associate(m) {
      CommunityComment.belongsTo(m.CommunityPost, { foreignKey: 'postId', as: 'post' });
      CommunityComment.belongsTo(m.User, { foreignKey: 'userId', as: 'author' });
      CommunityComment.belongsTo(m.CommunityComment, { foreignKey: 'parentId', as: 'parent' });
      CommunityComment.hasMany(m.CommunityComment, { foreignKey: 'parentId', as: 'replies' });
    }
  }
  CommunityComment.init(
    {
      id: col.pk(),
      communityId: col.fk(),
      postId: col.fk(),
      userId: col.fk(),
      /** One level of replies: a reply always points at a top-level comment. */
      parentId: col.fk(true),
      body: col.text({ allowNull: false }),
      likeCount: col.int(0),
      ...moderation(),
    },
    opts(sequelize, 'CommunityComment', 'community_comments', { indexes: [{ fields: ['post_id', 'status', 'created_at'] }, { fields: ['parent_id'] }, { fields: ['user_id'] }] }),
  );

  class CommunityLike extends Model {}
  CommunityLike.init(
    {
      id: col.pk(),
      userId: col.fk(),
      targetType: col.enum(C.COMMUNITY_REPORT_TARGET), // post | comment
      targetId: col.fk(),
    },
    opts(sequelize, 'CommunityLike', 'community_likes', { indexes: [{ unique: true, fields: ['user_id', 'target_type', 'target_id'] }, { fields: ['target_type', 'target_id'] }] }),
  );

  class CommunityMessage extends Model {
    static associate(m) {
      CommunityMessage.belongsTo(m.Community, { foreignKey: 'communityId', as: 'community' });
      CommunityMessage.belongsTo(m.User, { foreignKey: 'userId', as: 'author' });
    }
  }
  CommunityMessage.init(
    { id: col.pk(), communityId: col.fk(), userId: col.fk(), body: col.text({ allowNull: false }), ...moderation() },
    opts(sequelize, 'CommunityMessage', 'community_messages', { indexes: [{ fields: ['community_id', 'created_at'] }, { fields: ['user_id'] }] }),
  );

  class CommunityReport extends Model {
    static associate(m) {
      CommunityReport.belongsTo(m.Community, { foreignKey: 'communityId', as: 'community' });
      CommunityReport.belongsTo(m.User, { foreignKey: 'reporterId', as: 'reporter' });
    }
  }
  CommunityReport.init(
    {
      id: col.pk(),
      communityId: col.fk(),
      reporterId: col.fk(),
      targetType: col.enum(C.COMMUNITY_REPORT_TARGET),
      targetId: col.fk(),
      reason: col.enum(C.COMMUNITY_REPORT_REASON),
      note: col.str(500),
      status: col.enum(C.COMMUNITY_REPORT_STATUS, C.COMMUNITY_REPORT_STATUS.OPEN),
      /** hide | dismiss */
      resolution: col.str(40),
      resolutionNote: col.str(500),
      resolvedBy: col.fk(true),
      resolvedAt: col.date(),
    },
    opts(sequelize, 'CommunityReport', 'community_reports', {
      indexes: [{ unique: true, fields: ['reporter_id', 'target_type', 'target_id'] }, { fields: ['status', 'created_at'] }, { fields: ['target_type', 'target_id'] }],
    }),
  );

  return { Community, CommunityMember, CommunityInterest, CommunityPost, CommunityComment, CommunityLike, CommunityMessage, CommunityReport };
}

module.exports = { define };

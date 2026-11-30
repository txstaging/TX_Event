'use strict';

/**
 * App-level content managed by the platform admin, plus support requests:
 * AppDocument (terms / privacy, M-14j) · HelpFaqItem (M-14e) · SupportTicket (M-14e).
 */
const { Model } = require('sequelize');
const { col, opts } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  /** One row per kind. `sections` = [{ title: {en,ar}, body: {en,ar} }] in display order. */
  class AppDocument extends Model {}
  AppDocument.init(
    {
      id: col.pk(),
      kind: col.enum(C.LEGAL_KIND, undefined, { unique: true }),
      title: col.json({}),
      sections: col.json([]),
      version: col.int(1),
      updatedBy: col.fk(true),
    },
    opts(sequelize, 'AppDocument', 'app_documents'),
  );

  class HelpFaqItem extends Model {}
  HelpFaqItem.init(
    {
      id: col.pk(),
      question: col.json({}), // { en, ar }
      answer: col.json({}), // { en, ar }
      sortOrder: col.int(0),
      active: col.bool(true),
      createdBy: col.fk(true),
      updatedBy: col.fk(true),
    },
    opts(sequelize, 'HelpFaqItem', 'help_faq_items', { indexes: [{ fields: ['active', 'sort_order'] }] }),
  );

  class SupportTicket extends Model {
    static associate(m) {
      SupportTicket.belongsTo(m.User, { foreignKey: 'userId', as: 'user' });
    }
  }
  SupportTicket.init(
    {
      id: col.pk(),
      /** Human reference shown to the person: SUP-1001 */
      number: col.int(0, { unique: true }),
      /** null when the request came from a signed-out user. */
      userId: col.fk(true),
      kind: col.enum(C.SUPPORT_TICKET_KIND, 'support'),
      status: col.enum(C.SUPPORT_TICKET_STATUS, 'open'),
      email: col.strReq(255),
      name: col.str(160),
      subject: col.str(200),
      message: col.text({ allowNull: false }),
      language: col.str(8),
      /** { appVersion, platform, device, screen } — diagnostics the app attaches to a bug report. */
      context: col.json({}),
    },
    opts(sequelize, 'SupportTicket', 'support_tickets', { indexes: [{ fields: ['user_id'] }, { fields: ['status', 'created_at'] }] }),
  );

  return { AppDocument, HelpFaqItem, SupportTicket };
}

module.exports = { define };

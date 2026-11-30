'use strict';

/** Reports: DataExport — scoped, masked, audited, expiring CSV exports (OP-006). */
const { Model } = require('sequelize');
const { col, opts } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  class DataExport extends Model {
    static associate(m) {
      DataExport.belongsTo(m.User, { foreignKey: 'requestedBy', as: 'requester' });
    }
  }
  DataExport.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      organizationId: col.fk(),
      /** registrations | orders | scans | attendees | meetings | news */
      kind: col.strReq(40),
      params: col.json({}),
      status: col.enum(C.EXPORT_STATUS, 'queued'),
      rowCount: col.intNull(),
      /** Fields removed from the file for this role, e.g. ['phone'] */
      maskedFields: col.json([]),
      filePath: col.str(500),
      error: col.str(300),
      requestedBy: col.fk(true),
      expiresAt: col.date(),
      downloadCount: col.int(0),
    },
    opts(sequelize, 'DataExport', 'data_exports', { indexes: [{ fields: ['event_id', 'created_at'] }] }),
  );
  return { DataExport };
}

module.exports = { define };

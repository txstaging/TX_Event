'use strict';

/**
 * CSV exports (OP-006, screen RP-03): scoped to the event, role-based field masking, audited on create AND
 * download, files expire after 24 hours. Generation runs right after creation (setImmediate) and the
 * `reports.exports` job picks up anything left queued and removes expired files.
 */
const fs = require('fs');
const path = require('path');
const { Op } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const { forbidden, notFound, gone, conflict } = require('../../shared/errors');
const { paginate } = require('../../shared/http');
const { P } = require('../../shared/permissions');
const audit = require('../../shared/services/audit');
const logger = require('../../shared/logger');
const { parseRange } = require('./stats');

const EXPORT_DIR = path.join(__dirname, '..', '..', '..', 'storage', 'exports');
const RELATIVE_DIR = 'storage/exports';
const TTL_MS = 24 * 3600_000;
const ROW_LIMIT = 50_000;

/** Extra permission needed (on top of exports.create) for each export kind. */
const KIND_PERMISSION = { registrations: null, orders: P.REPORTS_FINANCE, scans: P.CHECKIN_READ, attendees: P.ATTENDEES_READ, meetings: null, news: null };
const KINDS = Object.keys(KIND_PERMISSION);

/**
 * Field masking policy. Phone numbers are the most sensitive attendee field: only roles that can manage the team
 * (owners) see them whole. Payment references are visible only with reports.finance.
 */
function maskedFieldsFor(permissions) {
  const masked = [];
  if (!permissions.has(P.TEAM_WRITE)) masked.push('phone');
  if (!permissions.has(P.REPORTS_FINANCE)) masked.push('paymentRef');
  return masked;
}

const maskPhone = (v) => (v ? `${'*'.repeat(Math.max(String(v).length - 2, 3))}${String(v).slice(-2)}` : '');
const MASKERS = { phone: maskPhone, paymentRef: (v) => (v ? '***' : '') };

/** Quote a CSV cell; neutralise spreadsheet formulas (=, +, -, @) so exported data cannot execute in Excel. */
function cell(value) {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const toCsv = (columns, records) => `${[columns.join(','), ...records.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\r\n')}\r\n`;

const dateWhere = (field, range) => ({ [field]: { [Op.gte]: range.from, [Op.lt]: range.to } });

/** Row builders per kind. They return plain records; masking is applied afterwards by field name. */
const BUILDERS = {
  async registrations(event, range) {
    const regs = await models.Registration.findAll({ where: { eventId: event.id, ...dateWhere('startedAt', range) }, include: [{ model: models.User, as: 'user', attributes: ['fullName', 'email', 'phone'] }, { model: models.PassType, as: 'passType', attributes: ['key'] }], order: [['startedAt', 'ASC']], limit: ROW_LIMIT });
    return regs.map((r) => ({ registrationId: r.id, status: r.status, startedAt: r.startedAt, completedAt: r.completedAt, fullName: r.user && r.user.fullName, email: r.user && r.user.email, phone: r.user && r.user.phone, passType: r.passType && r.passType.key }));
  },
  async orders(event, range) {
    const orders = await models.Order.findAll({ where: { eventId: event.id, ...dateWhere('createdAt', range) }, order: [['orderNumber', 'ASC']], limit: ROW_LIMIT });
    return orders.map((o) => ({ orderNumber: o.orderNumber, status: o.status, buyerName: o.buyerName, buyerEmail: o.buyerEmail, company: o.companyName, currency: o.currency, totalMinor: o.totalMinor, refundedMinor: o.refundedMinor, paidAt: o.paidAt, provider: o.provider, paymentRef: o.providerRef, invoiceNumber: o.invoiceNumber }));
  },
  async scans(event, range) {
    const scans = await models.CheckIn.findAll({ where: { eventId: event.id, ...dateWhere('scannedAt', range) }, include: [{ model: models.Ticket, as: 'ticket', attributes: ['publicCode', 'holderName'], required: false }, { model: models.ScanDevice, as: 'device', attributes: ['label'], required: false }], order: [['scannedAt', 'ASC']], limit: ROW_LIMIT });
    return scans.map((s) => ({ scannedAt: s.scannedAt, decision: s.decision, reasonCode: s.reasonCode, source: s.source, official: s.official, ticketCode: s.ticket && s.ticket.publicCode, attendee: s.ticket && s.ticket.holderName, device: s.device && s.device.label }));
  },
  async attendees(event, range) {
    const tickets = await models.Ticket.findAll({ where: { eventId: event.id, ...dateWhere('createdAt', range) }, include: [{ model: models.User, as: 'holder', attributes: ['phone'], required: false }, { model: models.PassType, as: 'passType', attributes: ['key'] }], order: [['createdAt', 'ASC']], limit: ROW_LIMIT });
    return tickets.map((t) => ({ ticketCode: t.publicCode, fullName: t.holderName, email: t.holderEmail, phone: t.holder && t.holder.phone, status: t.status, passType: t.passType && t.passType.key, issuedAt: t.issuedAt }));
  },
  async meetings(event, range) {
    const meetings = await models.Meeting.findAll({ where: { eventId: event.id, ...dateWhere('startsAt', range) }, include: [{ model: models.User, as: 'requester', attributes: ['fullName'] }, { model: models.User, as: 'recipient', attributes: ['fullName'] }], order: [['startsAt', 'ASC']], limit: ROW_LIMIT });
    return meetings.map((m) => ({ meetingId: m.id, status: m.status, type: m.meetingType, source: m.source, startsAt: m.startsAt, endsAt: m.endsAt, requester: m.requester && m.requester.fullName, recipient: m.recipient && m.recipient.fullName }));
  },
  async news(event, range) {
    const items = await models.NewsItem.findAll({ where: { eventId: event.id, ...dateWhere('createdAt', range) }, order: [['createdAt', 'ASC']], limit: ROW_LIMIT });
    return items.map((n) => ({ newsId: n.id, type: n.type, status: n.status, title: n.title && n.title.en, isUrgent: n.isUrgent, publishedAt: n.publishedAt }));
  },
};

function applyMasking(records, masked) {
  return records.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, masked.includes(k) ? MASKERS[k](v) : v])));
}

const serialize = (e) => ({ id: e.id, kind: e.kind, params: e.params, status: e.status, rowCount: e.rowCount, maskedFields: e.maskedFields, error: e.error, expiresAt: e.expiresAt, downloadCount: e.downloadCount, requestedBy: e.requester ? e.requester.fullName : null, createdAt: e.createdAt });

async function create(req, event, { kind, params }) {
  const needed = KIND_PERMISSION[kind];
  if (needed && !req.ctx.permissions.has(needed)) {
    await audit.denied(req, 'export.denied', { objectType: 'export', objectId: kind, objectLabel: kind, reason: `export of ${kind} requires ${needed}` });
    throw forbidden(`Exporting ${kind} requires ${needed}`, 'EXPORT_NOT_ALLOWED');
  }
  parseRange(params || {}); // validate before queueing
  const record = await models.DataExport.create({
    eventId: event.id, organizationId: event.organizationId, kind, params: params || {}, status: C.EXPORT_STATUS.QUEUED,
    maskedFields: maskedFieldsFor(req.ctx.permissions), requestedBy: req.user.id,
  });
  await audit.record(req, { action: 'export.created', objectType: 'export', objectId: record.id, objectLabel: kind, after: { kind, params: record.params, maskedFields: record.maskedFields } });
  setImmediate(() => generate(record.id).catch((err) => logger.error({ err, exportId: record.id }, 'export generation failed')));
  return serialize(record);
}

/**
 * Build the CSV for a queued export. The row lock (SKIP LOCKED) is held until the file is written and the status
 * flipped, so two instances never build the same file and there is no half-done "running" state to recover from.
 */
async function generate(id) {
  const { sequelize } = require('../../database');
  return sequelize.transaction(async (t) => {
    const record = await models.DataExport.findOne({ where: { id, status: C.EXPORT_STATUS.QUEUED }, lock: t.LOCK.UPDATE, skipLocked: true, transaction: t });
    if (!record) return null;
    try {
      const event = await models.Event.findByPk(record.eventId);
      const data = applyMasking(await BUILDERS[record.kind](event, parseRange(record.params || {})), record.maskedFields);
      fs.mkdirSync(EXPORT_DIR, { recursive: true });
      fs.writeFileSync(path.join(EXPORT_DIR, `${record.id}.csv`), toCsv(data.length ? Object.keys(data[0]) : [], data), 'utf8');
      await record.update({ status: C.EXPORT_STATUS.READY, rowCount: data.length, filePath: `${RELATIVE_DIR}/${record.id}.csv`, expiresAt: new Date(Date.now() + TTL_MS) }, { transaction: t });
    } catch (err) {
      await record.update({ status: C.EXPORT_STATUS.FAILED, error: String(err.message).slice(0, 300) }, { transaction: t });
    }
    return record;
  });
}

async function list(event, query) {
  const { rows, meta } = await paginate(models.DataExport, query, { where: { eventId: event.id }, include: [{ model: models.User, as: 'requester', attributes: ['fullName'] }], order: [['createdAt', 'DESC']] });
  return { rows: rows.map(serialize), meta };
}

async function load(event, id) {
  const record = await models.DataExport.findOne({ where: { id, eventId: event.id }, include: [{ model: models.User, as: 'requester', attributes: ['fullName'] }] });
  if (!record) throw notFound('Export');
  return record;
}

const removeFile = (record) => {
  if (record.filePath) fs.rmSync(path.join(EXPORT_DIR, path.basename(record.filePath)), { force: true });
};

/** Validates expiry + scope, audits, and returns { filePath, fileName } for streaming. */
async function prepareDownload(req, event, id) {
  const record = await load(event, id);
  if (record.status === C.EXPORT_STATUS.EXPIRED || (record.expiresAt && record.expiresAt < new Date())) {
    if (record.status !== C.EXPORT_STATUS.EXPIRED) {
      removeFile(record);
      await record.update({ status: C.EXPORT_STATUS.EXPIRED });
    }
    throw gone('This export has expired. Create a new one.', 'EXPORT_EXPIRED');
  }
  if (record.status !== C.EXPORT_STATUS.READY) throw conflict(`The export is ${record.status}`, 'EXPORT_NOT_READY');
  const filePath = path.join(EXPORT_DIR, path.basename(record.filePath)); // basename: never trust a stored path blindly
  if (!fs.existsSync(filePath)) throw gone('The export file is no longer available', 'EXPORT_EXPIRED');
  await record.increment('downloadCount');
  await audit.record(req, { action: 'export.downloaded', objectType: 'export', objectId: record.id, objectLabel: record.kind, after: { maskedFields: record.maskedFields } });
  return { filePath, fileName: `${record.kind}-${event.slug}-${record.id.slice(0, 8)}.csv` };
}

/** Job: generate leftovers and expire files older than their TTL. */
async function expireOld(now = new Date()) {
  const stale = await models.DataExport.findAll({ where: { status: C.EXPORT_STATUS.READY, expiresAt: { [Op.lt]: now } } });
  for (const record of stale) {
    removeFile(record);
    await record.update({ status: C.EXPORT_STATUS.EXPIRED, filePath: null });
  }
  return stale.length;
}

async function runQueued() {
  const queued = await models.DataExport.findAll({ where: { status: C.EXPORT_STATUS.QUEUED, createdAt: { [Op.lt]: new Date(Date.now() - 10_000) } }, limit: 10 });
  for (const record of queued) await generate(record.id);
  return queued.length;
}

module.exports = { KINDS, create, generate, list, load, serialize, prepareDownload, expireOld, runQueued, maskedFieldsFor, toCsv, EXPORT_DIR };

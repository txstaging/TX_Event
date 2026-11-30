'use strict';

/**
 * Content import (EV-005, screen IM-01): validate speakers/partners from CSV or JSON rows, then commit the valid
 * rows as DRAFTS tagged with an importBatchId. Validation is always re-run server-side at commit time.
 */
const { randomUUID } = require('crypto');
const { parse: parseCsv } = require('csv-parse/sync');
const { sequelize, models } = require('../../database');
const bus = require('../../shared/bus');
const audit = require('../../shared/services/audit');
const { badRequest } = require('../../shared/errors');
const C = require('../../shared/constants');
const { unsafeLinkReason } = require('./links');

const { Speaker, Partner, ContentRevision } = models;

const ALIASES = {
  speakers: {
    fullname: 'fullNameEn', fullnameen: 'fullNameEn', name: 'fullNameEn', nameen: 'fullNameEn', fullnamear: 'fullNameAr', namear: 'fullNameAr',
    title: 'titleEn', titleen: 'titleEn', jobtitle: 'titleEn', titlear: 'titleAr',
    company: 'company', organization: 'company', role: 'role', type: 'role',
    bio: 'bioEn', bioen: 'bioEn', bioar: 'bioAr', email: 'email',
    linkedin: 'linkedinUrl', linkedinurl: 'linkedinUrl', website: 'websiteUrl', websiteurl: 'websiteUrl', photo: 'photoUrl', photourl: 'photoUrl',
  },
  partners: {
    name: 'nameEn', nameen: 'nameEn', partnername: 'nameEn', namear: 'nameAr', kind: 'kind', type: 'kind',
    category: 'category', tier: 'tier', website: 'websiteUrl', websiteurl: 'websiteUrl', logo: 'logoUrl', logourl: 'logoUrl',
    description: 'descriptionEn', descriptionen: 'descriptionEn', descriptionar: 'descriptionAr',
  },
};
const LINK_FIELDS = { speakers: ['linkedinUrl', 'websiteUrl', 'photoUrl'], partners: ['websiteUrl', 'logoUrl'] };
const LOCALIZED = { speakers: ['fullName', 'title', 'bio'], partners: ['name', 'description'] };

const clean = (v) => (v === undefined || v === null ? '' : String(v).trim());

/** Flatten a CSV/JSON row into canonical keys (accepts `fullName: {en, ar}` objects too). */
function normalizeRow(kind, raw) {
  const out = {};
  for (const [key, value] of Object.entries(raw || {})) {
    const canonical = ALIASES[kind][key.toLowerCase().replace(/[^a-z0-9]/g, '')];
    const base = LOCALIZED[kind].find((f) => f === key);
    if (base && value && typeof value === 'object') {
      out[`${base}En`] = clean(value.en);
      out[`${base}Ar`] = clean(value.ar);
    } else if (canonical) {
      out[canonical] = clean(value);
    }
  }
  return out;
}

const keyOf = (v) => clean(v).toLowerCase();

async function existingKeys(kind, eventId) {
  if (kind === 'speakers') {
    const rows = await Speaker.findAll({ where: { eventId }, attributes: ['email', 'fullName'] });
    return { emails: new Set(rows.map((r) => keyOf(r.email)).filter(Boolean)), names: new Set(rows.map((r) => keyOf(r.fullName.en)).filter(Boolean)) };
  }
  const rows = await Partner.findAll({ where: { eventId }, attributes: ['name'] });
  return { emails: new Set(), names: new Set(rows.map((r) => keyOf(r.name.en)).filter(Boolean)) };
}

const problem = (code, field, message) => ({ code, field, message });

function checkRow(kind, row) {
  const problems = [];
  const nameField = kind === 'speakers' ? 'fullNameEn' : 'nameEn';
  if (!row[nameField]) problems.push(problem('missing', nameField, kind === 'speakers' ? 'Full name (EN) is required' : 'Name (EN) is required'));
  if (kind === 'partners') {
    if (!row.kind) problems.push(problem('missing', 'kind', 'Type is required (sponsor, exhibitor or investor_partner)'));
    else if (!C.values(C.PARTNER_KIND).includes(row.kind)) problems.push(problem('invalid', 'kind', `Unknown type "${row.kind}"`));
  } else if (row.role && !C.values(C.SPEAKER_ROLE).includes(row.role)) {
    problems.push(problem('invalid', 'role', `Unknown role "${row.role}"`));
  }
  if (kind === 'speakers' && row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) problems.push(problem('invalid', 'email', 'Invalid e-mail address'));
  for (const f of LINK_FIELDS[kind]) {
    const reason = unsafeLinkReason(row[f]);
    if (reason) problems.push(problem('unsafe_link', f, reason));
  }
  return problems;
}

function parseInput(kind, { rows, csv }) {
  if (rows) return rows;
  if (csv === undefined) throw badRequest('Provide either rows or csv', undefined, 'IMPORT_INPUT_MISSING');
  try {
    return parseCsv(csv, { columns: true, skip_empty_lines: true, trim: true, bom: true, relax_column_count: true });
  } catch (err) {
    throw badRequest(`The CSV could not be read: ${err.message}`, undefined, 'CSV_INVALID');
  }
}

/** Per-row problems + counts. Returns the accepted (normalized) rows as well for the commit step. */
async function validateRows(event, kind, input) {
  const records = parseInput(kind, input).map((raw) => normalizeRow(kind, raw));
  const existing = await existingKeys(kind, event.id);
  const seen = { emails: new Map(), names: new Map() };
  const skipped = [];
  const accepted = [];

  records.forEach((row, i) => {
    const rowNo = i + 1;
    const problems = checkRow(kind, row);
    const name = keyOf(kind === 'speakers' ? row.fullNameEn : row.nameEn);
    const email = kind === 'speakers' ? keyOf(row.email) : '';
    const dup = (field, set, map, key, label) => {
      if (set.has(key)) problems.push(problem('duplicate', field, `${label} already exists in this event`));
      else if (map.has(key)) problems.push(problem('duplicate', field, `${label} is repeated (first seen in row ${map.get(key)})`));
    };
    if (email) dup('email', existing.emails, seen.emails, email, 'E-mail');
    if (name) dup(kind === 'speakers' ? 'fullNameEn' : 'nameEn', existing.names, seen.names, name, 'Name');
    if (email && !seen.emails.has(email)) seen.emails.set(email, rowNo);
    if (name && !seen.names.has(name)) seen.names.set(name, rowNo);

    if (problems.length) skipped.push({ row: rowNo, name: row.fullNameEn || row.nameEn || null, email: row.email || null, problems });
    else accepted.push(row);
  });

  const withCode = (code) => skipped.filter((s) => s.problems.some((p) => p.code === code)).length;
  return {
    kind,
    counts: { total: records.length, valid: accepted.length, duplicates: withCode('duplicate'), missing: withCode('missing'), unsafe: withCode('unsafe_link'), invalid: withCode('invalid') },
    skipped,
    accepted,
  };
}

async function validate(event, kind, input) {
  const { accepted, ...report } = await validateRows(event, kind, input);
  return report;
}

const loc = (row, base) => ({ en: row[`${base}En`] || '', ar: row[`${base}Ar`] || '' });
const orNull = (v) => v || null;

const builders = {
  speakers: (row, base) => ({ ...base, fullName: loc(row, 'fullName'), title: loc(row, 'title'), bio: loc(row, 'bio'), company: orNull(row.company), role: row.role || C.SPEAKER_ROLE.SPEAKER, email: orNull(row.email && row.email.toLowerCase()), linkedinUrl: orNull(row.linkedinUrl), websiteUrl: orNull(row.websiteUrl), photoUrl: orNull(row.photoUrl) }),
  partners: (row, base) => ({ ...base, name: loc(row, 'name'), description: loc(row, 'description'), kind: row.kind, category: orNull(row.category), tier: orNull(row.tier), websiteUrl: orNull(row.websiteUrl), logoUrl: orNull(row.logoUrl) }),
};

async function commit(req, event, kind, input) {
  const { accepted, ...report } = await validateRows(event, kind, input);
  const batchId = `imp_${randomUUID().slice(0, 8)}`;
  const model = kind === 'speakers' ? Speaker : Partner;
  const entityType = kind === 'speakers' ? 'speaker' : 'partner';

  const created = await sequelize.transaction(async (transaction) => {
    const base = { eventId: event.id, status: C.CONTENT_STATUS.DRAFT, importBatchId: batchId, createdBy: req.user.id, updatedBy: req.user.id };
    const rows = await model.bulkCreate(accepted.map((r) => builders[kind](r, base)), { transaction });
    await ContentRevision.bulkCreate(rows.map((r) => ({ eventId: event.id, entityType, entityId: r.id, version: 1, action: 'created', snapshot: r.toJSON(), note: `import ${batchId}`, editedBy: req.user.id })), { transaction });
    await audit.record(req, { action: 'content.imported', objectType: kind, objectId: batchId, objectLabel: `${rows.length} ${kind} imported`, after: { batchId, ...report.counts }, transaction });
    return rows;
  });
  for (const r of created) bus.emit('content.changed', { event, entityType, entityId: r.id, action: 'created' });
  return { ...report, batchId, inserted: created.length, mode: 'valid_only' };
}

module.exports = { validate, commit };

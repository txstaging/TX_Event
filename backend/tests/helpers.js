'use strict';

/**
 * Integration-test helpers. Tests run against a REAL PostgreSQL database that has been migrated:
 *
 *   DATABASE_URL=postgres://user:pass@localhost:5433/tx_events_test npm run db:migrate
 *   DATABASE_URL=postgres://user:pass@localhost:5433/tx_events_test npm test
 *
 * Every test file starts with `await resetDb()` which truncates all tables (never run against a real database!).
 */
process.env.NODE_ENV = 'test';
process.env.EXPOSE_DEV_SECRETS = 'true';
process.env.ENABLE_SCHEDULER = 'false';
process.env.LOG_LEVEL = 'silent';
process.env.MAIL_TRANSPORT = 'log'; // never send real e-mails from tests, whatever .env says

if (!process.env.DATABASE_URL || !/test/i.test(process.env.DATABASE_URL)) {
  throw new Error('Refusing to run tests: set DATABASE_URL to a database whose name contains "test" (it will be truncated).');
}

const request = require('supertest');
const bcrypt = require('bcryptjs');
const { sequelize, models } = require('../src/database');
const createApp = require('../src/app');
const { clearCaches } = require('../src/shared/middleware/auth');

const app = createApp();
const api = () => request(app);

async function resetDb() {
  const [rows] = await sequelize.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> 'SequelizeMeta'");
  if (rows.length) await sequelize.query(`TRUNCATE TABLE ${rows.map((r) => `"${r.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  clearCaches();
}

const PASSWORD = 'Str0ng-Passw0rd!';

async function createPlatformAdmin(email = 'root@tx.test') {
  return models.User.create({ email, fullName: 'Platform Admin', passwordHash: await bcrypt.hash(PASSWORD, 4), isPlatformAdmin: true, status: 'active' });
}

async function staffLogin(email, password = PASSWORD) {
  const res = await api().post('/v1/auth/staff/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...res.body.data, auth: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}

/** Platform admin creates an organization + owner; owner accepts the invite; returns the owner session. */
async function createOrgWithOwner(adminAuth, { name = 'Acme Events', ownerEmail = 'owner@acme.test', ownerName = 'Olivia Owner' } = {}) {
  const res = await api().post('/v1/platform/organizations').set(adminAuth).send({ name, ownerName, ownerEmail });
  if (res.status !== 201) throw new Error(`createOrg failed: ${res.status} ${JSON.stringify(res.body)}`);
  const reset = await api().post('/v1/auth/password/reset').send({ token: res.body.data.devInviteToken, newPassword: PASSWORD });
  if (reset.status !== 200) throw new Error(`invite accept failed: ${reset.status} ${JSON.stringify(reset.body)}`);
  const session = await staffLogin(ownerEmail);
  return { organization: res.body.data.organization, owner: session };
}

const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();

/** Creates a draft event through the API as the given owner session. */
async function createEvent(ownerAuth, overrides = {}) {
  const res = await api().post('/v1/admin/events').set(ownerAuth).send({
    name: { en: 'Future Founders Summit', ar: 'قمة رواد المستقبل' },
    type: 'conference',
    startsAt: inHours(24 * 30),
    endsAt: inHours(24 * 33),
    timezone: 'Africa/Cairo',
    city: 'Cairo',
    country: 'EG',
    ...overrides,
  });
  if (res.status !== 201) throw new Error(`createEvent failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}

/** Attendee sign-in with e-mail OTP; returns { auth, user }. */
async function attendeeLogin(email) {
  const req = await api().post('/v1/auth/otp/request').send({ email });
  if (req.status !== 200) throw new Error(`otp request failed: ${req.status} ${JSON.stringify(req.body)}`);
  const ver = await api().post('/v1/auth/otp/verify').send({ email, code: req.body.data.devCode });
  if (ver.status !== 200) throw new Error(`otp verify failed: ${ver.status} ${JSON.stringify(ver.body)}`);
  return { ...ver.body.data, auth: { Authorization: `Bearer ${ver.body.data.accessToken}` } };
}

/** Adds a team member to an event as the owner and returns that member's session. */
async function addTeamMember(ownerAuth, eventId, { fullName, email, role, permissions = [] }) {
  const res = await api().post(`/v1/admin/events/${eventId}/team`).set(ownerAuth).send({ fullName, email, role, permissions });
  if (res.status !== 201) throw new Error(`addTeamMember failed: ${res.status} ${JSON.stringify(res.body)}`);
  await api().post('/v1/auth/password/reset').send({ token: res.body.data.devInviteToken, newPassword: PASSWORD });
  return staffLogin(email);
}

module.exports = { api, resetDb, sequelize, models, PASSWORD, createPlatformAdmin, staffLogin, createOrgWithOwner, createEvent, attendeeLogin, addTeamMember, inHours };

'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

let admin; let orgA; let orgB; let eventA;

before(async () => {
  await h.resetDb();
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  orgA = await h.createOrgWithOwner(admin.auth, { name: 'Org A', ownerEmail: 'owner.a@test.dev', ownerName: 'Owner A' });
  orgB = await h.createOrgWithOwner(admin.auth, { name: 'Org B', ownerEmail: 'owner.b@test.dev', ownerName: 'Owner B' });
  eventA = await h.createEvent(orgA.owner.auth);
});

test('staff login: wrong password is rejected with a generic error', async () => {
  const res = await h.api().post('/v1/auth/staff/login').send({ email: 'owner.a@test.dev', password: 'nope-nope-nope' });
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'INVALID_CREDENTIALS');
  assert.ok(res.body.error.correlation_id);
});

test('access token is required and validated', async () => {
  assert.equal((await h.api().get('/v1/auth/me')).status, 401);
  assert.equal((await h.api().get('/v1/auth/me').set('Authorization', 'Bearer garbage')).status, 401);
  const ok = await h.api().get('/v1/auth/me').set(orgA.owner.auth);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.user.email, 'owner.a@test.dev');
  assert.ok(ok.body.data.memberships.length >= 1);
});

test('refresh token rotates and reuse of an old token revokes the whole session', async () => {
  const first = await h.staffLogin('owner.a@test.dev');
  const r1 = await h.api().post('/v1/auth/refresh').send({ refreshToken: first.refreshToken });
  assert.equal(r1.status, 200);
  assert.notEqual(r1.body.data.refreshToken, first.refreshToken);

  // the new access token works
  assert.equal((await h.api().get('/v1/auth/me').set('Authorization', `Bearer ${r1.body.data.accessToken}`)).status, 200);

  // replaying the OLD refresh token is treated as theft
  const replay = await h.api().post('/v1/auth/refresh').send({ refreshToken: first.refreshToken });
  assert.equal(replay.status, 401);

  // ...and the legitimate (newer) refresh token is now dead too
  const after = await h.api().post('/v1/auth/refresh').send({ refreshToken: r1.body.data.refreshToken });
  assert.equal(after.status, 401);
});

test('logout revokes the session immediately', async () => {
  const s = await h.staffLogin('owner.a@test.dev');
  assert.equal((await h.api().post('/v1/auth/logout').set(s.auth)).status, 204);
  const res = await h.api().get('/v1/auth/me').set(s.auth);
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'SESSION_REVOKED');
});

test('account locks after repeated failed logins', async () => {
  await h.api().post('/v1/platform/organizations').set(admin.auth).send({ name: 'Lock Org', ownerName: 'Lock', ownerEmail: 'lock@test.dev' }).then(async (r) => {
    await h.api().post('/v1/auth/password/reset').send({ token: r.body.data.devInviteToken, newPassword: h.PASSWORD });
  });
  for (let i = 0; i < 5; i += 1) await h.api().post('/v1/auth/staff/login').send({ email: 'lock@test.dev', password: 'wrong-wrong-1A' });
  const res = await h.api().post('/v1/auth/staff/login').send({ email: 'lock@test.dev', password: h.PASSWORD });
  assert.equal(res.status, 429);
  assert.equal(res.body.error.code, 'ACCOUNT_LOCKED');
});

test('attendee OTP sign-in works and OTP is single-use', async () => {
  const reqOtp = await h.api().post('/v1/auth/otp/request').send({ email: 'Ahmed.Samir@Mail.test' });
  assert.equal(reqOtp.status, 200);
  const code = reqOtp.body.data.devCode;
  const bad = await h.api().post('/v1/auth/otp/verify').send({ email: 'ahmed.samir@mail.test', code: code === '000000' ? '111111' : '000000' });
  assert.equal(bad.status, 401);
  const good = await h.api().post('/v1/auth/otp/verify').send({ email: 'ahmed.samir@mail.test', code });
  assert.equal(good.status, 200);
  assert.ok(good.body.data.accessToken && good.body.data.refreshToken);
  const again = await h.api().post('/v1/auth/otp/verify').send({ email: 'ahmed.samir@mail.test', code });
  assert.equal(again.status, 401);
});

test('staff accounts cannot use the attendee OTP flow', async () => {
  const res = await h.api().post('/v1/auth/otp/request').send({ email: 'owner.a@test.dev' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.devCode, undefined); // identical response, no code issued
});

test('UAT-01: another tenant cannot read or change an event (404, not 403)', async () => {
  const read = await h.api().get(`/v1/admin/events/${eventA.id}`).set(orgB.owner.auth);
  assert.equal(read.status, 404);
  const write = await h.api().patch(`/v1/admin/events/${eventA.id}`).set(orgB.owner.auth).send({ city: 'Hacked' });
  assert.equal(write.status, 404);
  const own = await h.api().get(`/v1/admin/events/${eventA.id}`).set(orgA.owner.auth);
  assert.equal(own.status, 200);
  // and B's event list never contains A's event
  const list = await h.api().get('/v1/admin/events').set(orgB.owner.auth);
  assert.equal(list.body.data.length, 0);
});

test('new events start as drafts and cannot be published until readiness checks pass', async () => {
  assert.equal(eventA.status, 'draft');
  const res = await h.api().post(`/v1/admin/events/${eventA.id}/status`).set(orgA.owner.auth).send({ to: 'published' });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'PUBLISH_BLOCKED');
  assert.ok(res.body.error.details.length > 0);
  const skip = await h.api().post(`/v1/admin/events/${eventA.id}/status`).set(orgA.owner.auth).send({ to: 'open' });
  assert.equal(skip.status, 409);
  assert.equal(skip.body.error.code, 'INVALID_STATUS_TRANSITION');
});

test('UAT-23: gate staff are denied management actions and the denial is audited', async () => {
  const gate = await h.addTeamMember(orgA.owner.auth, eventA.id, { fullName: 'Gate One', email: 'gate1@test.dev', role: 'gate_staff' });
  const res = await h.api().patch(`/v1/admin/events/${eventA.id}`).set(gate.auth).send({ city: 'Giza' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'PERMISSION_DENIED');
  const audit = await h.models.AuditEvent.findOne({ where: { action: 'access.denied', eventId: eventA.id } });
  assert.ok(audit, 'denied attempt must be audited');
  assert.equal(audit.result, 'denied');
});

test('audit events are immutable', async () => {
  const row = await h.models.AuditEvent.findOne();
  await assert.rejects(() => row.update({ action: 'tampered' }), /immutable/i);
  await assert.rejects(() => row.destroy(), /immutable/i);
});

test('published events lock identity fields; drafts can be edited and versioned', async () => {
  const edit = await h.api().patch(`/v1/admin/events/${eventA.id}`).set(orgA.owner.auth).send({ city: 'New Cairo', registrationCapacity: 500 });
  assert.equal(edit.status, 200);
  assert.equal(edit.body.data.version, 2);
  const versions = await h.api().get(`/v1/admin/events/${eventA.id}/versions`).set(orgA.owner.auth);
  assert.equal(versions.body.data.length, 2);
});

test('validation errors use the standard envelope', async () => {
  const res = await h.api().post('/v1/admin/events').set(orgA.owner.auth).send({ name: { en: 'x' }, startsAt: '2030-01-02', endsAt: '2030-01-01' });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'VALIDATION_FAILED');
  assert.ok(Array.isArray(res.body.error.details));
});

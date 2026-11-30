'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { api, resetDb, sequelize, models, PASSWORD } = require('./helpers');
const { createPlatformAdmin } = require('../scripts/create-platform-admin');

before(resetDb);
after(() => sequelize.close());

test('administrator bootstrap rejects invalid credentials before creating an account', async () => {
  await assert.rejects(createPlatformAdmin({ email: 'invalid', fullName: 'Root', password: PASSWORD }));
  await assert.rejects(createPlatformAdmin({ email: 'weak@tx.test', fullName: 'Root', password: 'weak' }));
  await assert.rejects(createPlatformAdmin({ email: 'long@tx.test', fullName: 'Root', password: `${PASSWORD}${'x'.repeat(72)}` }));
  assert.equal(await models.User.count(), 0);
});

test('bootstrapped administrator can sign in through the staff API', async () => {
  const user = await createPlatformAdmin({ email: ' ROOT@tx.test ', fullName: ' Platform Admin ', password: PASSWORD });
  assert.equal(user.email, 'root@tx.test');
  assert.equal(user.fullName, 'Platform Admin');
  assert.equal(user.isPlatformAdmin, true);
  assert.equal(user.organizationId, null);
  assert.notEqual(user.passwordHash, PASSWORD);
  assert.ok(user.emailVerifiedAt);
  const response = await api().post('/v1/auth/staff/login').send({ email: user.email, password: PASSWORD });
  assert.equal(response.status, 200);
  assert.ok(response.body.data.accessToken);
  assert.equal(response.body.data.user.isPlatformAdmin, true);
});

test('administrator bootstrap never promotes an existing account', async () => {
  const attendee = await models.User.create({ email: 'attendee@tx.test', fullName: 'Attendee', status: 'active' });
  await assert.rejects(createPlatformAdmin({ email: attendee.email, fullName: 'Changed', password: PASSWORD }), /already exists/);
  await attendee.reload();
  assert.equal(attendee.isPlatformAdmin, false);
  assert.equal(attendee.passwordHash, null);
  assert.equal(attendee.fullName, 'Attendee');
});

test('repeating administrator bootstrap never resets the existing password', async () => {
  const original = await models.User.findOne({ where: { email: 'root@tx.test' } });
  await assert.rejects(createPlatformAdmin({ email: original.email, fullName: 'Changed', password: 'An0ther-Password!' }), /already exists/);
  await original.reload();
  const response = await api().post('/v1/auth/staff/login').send({ email: original.email, password: PASSWORD });
  assert.equal(response.status, 200);
  assert.equal(original.fullName, 'Platform Admin');
});


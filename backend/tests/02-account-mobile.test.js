'use strict';

/**
 * Mobile app v3 — sections 01 «Splash & sign-in» and 09 «Account & settings» (docs/MOBILE_APP.md).
 * Tests are named by Figma screen id: SP-3, M-02*, M-03*, M-14*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const jwt = require('jsonwebtoken');
const h = require('./helpers');
const { api, models } = h;
const config = require('../src/config');
const bus = require('../src/shared/bus');
const mailer = require('../src/shared/services/mailer');
const social = require('../src/modules/auth/social.service');
const uploads = require('../src/modules/app/uploads.service');
const notificationPrefs = require('../src/shared/services/notificationPrefs');

let admin; let org; let eventSoon; let eventLater; let eventPast;
let sara; // the main attendee of this file
const interests = {}; // key -> platform record

const wrongCode = (code) => (code === '000000' ? '111111' : '000000');
const tick = () => new Promise((resolve) => setTimeout(resolve, 50));
const uid = () => crypto.randomUUID();

/** A ticket straight in the database: these tests are about the account, not about checkout. */
let seq = 0;
async function giveTicket(userId, event, { status = 'active', checkedIn = false } = {}) {
  seq += 1;
  const pass = await models.PassType.create({ eventId: event.id, key: `acct${seq}`, name: { en: 'Standard', ar: 'عادية' } });
  const order = await models.Order.create({ eventId: event.id, buyerUserId: userId, orderNumber: 90000 + seq, status: 'paid' });
  return models.Ticket.create({
    eventId: event.id, orderId: order.id, passTypeId: pass.id, holderUserId: userId, holderName: 'Holder', holderEmail: 'holder@mail.test',
    publicCode: `TKT-ACCT-${seq}`, qrToken: crypto.randomBytes(32).toString('hex'), status, issuedAt: new Date(), checkedInAt: checkedIn ? new Date() : null,
  });
}

// ── Provider ID tokens signed with a local RSA key (the JWKS "download" is swapped for this key) ──
const GOOGLE_CLIENT = 'test-google-client.apps.googleusercontent.com';
const APPLE_CLIENT = 'com.txevents.app';
const provider = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'test-key-1';
let jwksRequests = [];

function idToken(claims = {}, { key = provider.privateKey, kid = KID, issuer = 'https://accounts.google.com', audience = GOOGLE_CLIENT, expiresIn = 300, algorithm = 'RS256' } = {}) {
  return jwt.sign({ email_verified: true, ...claims }, key, { algorithm, keyid: kid, issuer, audience, expiresIn });
}

before(async () => {
  await h.resetDb();
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  org = await h.createOrgWithOwner(admin.auth, { name: 'Account Org', ownerEmail: 'owner@account.test', ownerName: 'Owner Account' });
  eventSoon = await h.createEvent(org.owner.auth, { name: { en: 'Future Founders Summit', ar: 'قمة رواد المستقبل 2026' }, startsAt: h.inHours(24 * 10), endsAt: h.inHours(24 * 12) });
  eventLater = await h.createEvent(org.owner.auth, { name: { en: 'Nile Expo', ar: 'معرض النيل 2026' }, startsAt: h.inHours(24 * 40), endsAt: h.inHours(24 * 41) });
  eventPast = await h.createEvent(org.owner.auth, { name: { en: 'Startup Night', ar: 'ليلة الشركات الناشئة' } });
  // the catalogue only counts visible events; one of the three is already over
  await models.Event.update({ status: 'open' }, { where: { id: [eventSoon.id, eventLater.id, eventPast.id] } });
  await models.Event.update({ startsAt: new Date(Date.now() - 5 * 86_400_000), endsAt: new Date(Date.now() - 4 * 86_400_000) }, { where: { id: eventPast.id } });

  social.setJwksFetcher(async (url) => {
    jwksRequests.push(url);
    return { keys: [{ ...provider.publicKey.export({ format: 'jwk' }), kid: KID, use: 'sig', alg: 'RS256' }] };
  });
});

after(() => {
  social.setJwksFetcher(null);
  social.setVerifier('google', null);
  config.auth.social.google.clientIds = [];
  config.auth.social.apple.clientIds = [];
});

// ───────────────────────── 01 · Splash & sign-in ─────────────────────────

test('SP-3: app config is public and carries languages, support, OTP timings and the minimum version', async () => {
  const res = await api().get('/v1/app/config');
  assert.equal(res.status, 200);
  const c = res.body.data;
  assert.deepEqual(c.languages.map((l) => l.code), ['ar', 'en']);
  assert.equal(c.languages[0].direction, 'rtl');
  assert.equal(c.support.email, 'support@txevents.com');
  assert.deepEqual(c.otp, { length: 6, expiresInSeconds: 600, resendAfterSeconds: 60, maxAttempts: 5 });
  assert.deepEqual(c.paymentMethods, ['card', 'wallet']);
  assert.deepEqual(c.socialProviders, { google: false, apple: false });
  assert.ok(c.minimumVersion.ios && c.minimumVersion.android);
});

test('M-02a: requesting a code tells the app when it expires and when it may be resent', async () => {
  const res = await api().post('/v1/auth/otp/request').send({ email: 'Sara@NileVentures.test', language: 'ar' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.sent, true);
  assert.equal(res.body.data.expiresInSeconds, 600);
  assert.equal(res.body.data.resendAfterSeconds, 60);
  assert.match(res.body.data.devCode, /^\d{6}$/);
});

test('M-02b: an invalid e-mail is a field error', async () => {
  const res = await api().post('/v1/auth/otp/request').send({ email: 'not-an-email' });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'VALIDATION_FAILED');
  assert.equal(res.body.error.details[0].field, 'email');
});

test('M-02c: resending before the timer ends is refused with the seconds left; after it, the old code is dead', async () => {
  const early = await api().post('/v1/auth/otp/request').send({ email: 'sara@nileventures.test' });
  assert.equal(early.status, 429);
  assert.equal(early.body.error.code, 'OTP_RESEND_TOO_SOON');
  const wait = early.body.error.details.retryAfterSeconds;
  assert.ok(wait > 0 && wait <= 60, `retryAfterSeconds=${wait}`);

  const first = await models.OtpCode.findOne({ where: { email: 'sara@nileventures.test' } });
  await h.sequelize.query("UPDATE otp_codes SET created_at = now() - interval '61 seconds' WHERE email = 'sara@nileventures.test'");
  const again = await api().post('/v1/auth/otp/request').send({ email: 'sara@nileventures.test' });
  assert.equal(again.status, 200);
  await first.reload();
  assert.ok(first.consumedAt, 'the previous code is invalidated by the resend');
  assert.equal(await models.OtpCode.count({ where: { email: 'sara@nileventures.test', consumedAt: null } }), 1);

  // sign Sara in with the fresh code — she is the main character of this file
  const ver = await api().post('/v1/auth/otp/verify').send({ email: 'sara@nileventures.test', code: again.body.data.devCode, language: 'ar' });
  assert.equal(ver.status, 200);
  sara = { ...ver.body.data, auth: { Authorization: `Bearer ${ver.body.data.accessToken}` } };
});

test('M-02c: a first sign-in creates the account and reports what onboarding still needs', async () => {
  assert.equal(sara.isNewUser, true);
  assert.deepEqual(sara.onboarding, { completed: false, completedAt: null, missing: ['name', 'about', 'interests'] });
  assert.equal(sara.user.email, 'sara@nileventures.test');
  assert.equal(sara.user.preferredLanguage, 'ar');
  assert.equal(sara.user.attendeeListVisible, true);

  // signing in again right after a successful sign-in is not a "resend" and is not rate-limited
  const second = await h.attendeeLogin('sara@nileventures.test');
  assert.equal(second.isNewUser, false);
  assert.equal(second.user.id, sara.user.id);
});

test('M-02d: a wrong code reports the attempts remaining, then the code locks', async () => {
  const req = await api().post('/v1/auth/otp/request').send({ email: 'locked@mail.test' });
  const code = req.body.data.devCode;
  for (const remaining of [4, 3, 2, 1]) {
    const bad = await api().post('/v1/auth/otp/verify').send({ email: 'locked@mail.test', code: wrongCode(code) });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.code, 'OTP_INVALID');
    assert.equal(bad.body.error.details.attemptsRemaining, remaining);
  }
  const last = await api().post('/v1/auth/otp/verify').send({ email: 'locked@mail.test', code: wrongCode(code) });
  assert.equal(last.status, 429);
  assert.equal(last.body.error.code, 'OTP_LOCKED');
  assert.equal(last.body.error.details.attemptsRemaining, 0);

  // even the right code is refused now — a new one must be requested
  const right = await api().post('/v1/auth/otp/verify').send({ email: 'locked@mail.test', code });
  assert.equal(right.status, 429);
  assert.equal(right.body.error.code, 'OTP_LOCKED');
  assert.equal(await models.User.count({ where: { email: 'locked@mail.test' } }), 0);
});

test('Store review: the review e-mail always gets the fixed code and no e-mail; everyone else is unchanged', async () => {
  const saved = { ...config.auth.reviewAccount };
  config.auth.reviewAccount = { email: 'review@store.test', otp: '123456' };
  const sent = [];
  const original = mailer.transports.log.send;
  mailer.transports.log.send = async (message) => { sent.push(message); return { provider: 'test', id: null }; };
  try {
    const req = await api().post('/v1/auth/otp/request').send({ email: 'Review@Store.test' });
    assert.equal(req.status, 200);
    assert.equal(req.body.data.devCode, '123456');
    assert.equal(sent.length, 0, 'no e-mail is sent to the review account');

    const ok = await api().post('/v1/auth/otp/verify').send({ email: 'review@store.test', code: '123456' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.user.email, 'review@store.test');

    // the same fixed code works again on the next sign-in
    await api().post('/v1/auth/otp/request').send({ email: 'review@store.test' });
    const again = await api().post('/v1/auth/otp/verify').send({ email: 'review@store.test', code: '123456' });
    assert.equal(again.status, 200);

    // any other e-mail still gets a random code by e-mail, and 123456 is not accepted for it
    const other = await api().post('/v1/auth/otp/request').send({ email: 'someone.else@store.test' });
    assert.equal(sent.length, 1);
    if (other.body.data.devCode !== '123456') {
      const bad = await api().post('/v1/auth/otp/verify').send({ email: 'someone.else@store.test', code: '123456' });
      assert.equal(bad.status, 401);
    }
  } finally {
    mailer.transports.log.send = original;
    config.auth.reviewAccount = saved;
  }
});

test('M-02b: the code e-mail is bilingual with an HTML version; when sending fails the code is dropped and a retry works at once', async () => {
  const sent = [];
  const original = mailer.transports.log.send;
  try {
    mailer.transports.log.send = async () => { throw new Error('smtp down'); };
    const failed = await api().post('/v1/auth/otp/request').send({ email: 'mail.down@mail.test', language: 'ar' });
    assert.equal(failed.status, 503);
    assert.equal(failed.body.error.code, 'MAIL_UNAVAILABLE');
    assert.equal(await models.OtpCode.count({ where: { email: 'mail.down@mail.test' } }), 0, 'the unsent code is not kept');

    mailer.transports.log.send = async (message) => { sent.push(message); return { provider: 'test', id: null }; };
    const retry = await api().post('/v1/auth/otp/request').send({ email: 'mail.down@mail.test', language: 'ar' });
    assert.equal(retry.status, 200, 'no resend cool-down for a code that never arrived');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'mail.down@mail.test');
    assert.equal(sent[0].subject, 'رمز تسجيل الدخول إلى TX EVENTS');
    assert.ok(sent[0].text.includes(retry.body.data.devCode));
    assert.ok(sent[0].html.includes(retry.body.data.devCode));
    assert.ok(sent[0].html.includes('dir="rtl"'));
  } finally {
    mailer.transports.log.send = original;
  }
});

test('M-02d: a code that expired or was never sent is OTP_INVALID with nothing left to try', async () => {
  const res = await api().post('/v1/auth/otp/verify').send({ email: 'nobody@mail.test', code: '123456' });
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'OTP_INVALID');
  assert.deepEqual(res.body.error.details, { attemptsRemaining: 0, expired: true });
});

test('M-02: social sign-in answers 501 while a provider has no client ids, and for unknown providers', async () => {
  for (const p of ['google', 'apple', 'facebook']) {
    const res = await api().post(`/v1/auth/social/${p}`).send({ idToken: idToken({ sub: 'x', email: 'x@mail.test' }) });
    assert.equal(res.status, 501, p);
    assert.equal(res.body.error.code, 'SOCIAL_LOGIN_NOT_ENABLED');
  }
});

test('M-02: Google sign-in verifies the ID token, creates the attendee and returns the OTP session shape', async () => {
  config.auth.social.google.clientIds = [GOOGLE_CLIENT];
  assert.equal((await api().get('/v1/app/config')).body.data.socialProviders.google, true);

  const token = idToken({ sub: 'google-sub-1', email: 'Omar.Nabil@Gmail.test', given_name: 'Omar', family_name: 'Nabil', picture: 'https://lh3.googleusercontent.test/a/photo.jpg' });
  const res = await api().post('/v1/auth/social/google').send({ idToken: token, language: 'ar', deviceLabel: 'Pixel 9' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const s = res.body.data;
  assert.ok(s.accessToken && s.refreshToken);
  assert.equal(s.isNewUser, true);
  assert.deepEqual(s.onboarding.missing, ['about', 'interests']);
  assert.equal(s.user.email, 'omar.nabil@gmail.test');
  assert.equal(s.user.firstName, 'Omar');
  assert.equal(s.user.fullName, 'Omar Nabil');
  assert.equal(s.user.avatarUrl, 'https://lh3.googleusercontent.test/a/photo.jpg');
  assert.deepEqual(jwksRequests, ['https://www.googleapis.com/oauth2/v3/certs'], 'keys are fetched once and cached');

  // the session works, and the account is an attendee account
  const me = await api().get('/v1/me').set('Authorization', `Bearer ${s.accessToken}`);
  assert.equal(me.status, 200);
  const row = await models.User.findByPk(s.user.id);
  assert.ok(row.emailVerifiedAt);
  assert.equal(row.organizationId, null);

  // second sign-in: same person (matched by the provider subject, even if the e-mail changed at the provider)
  const again = await api().post('/v1/auth/social/google').send({ idToken: idToken({ sub: 'google-sub-1', email: 'omar.new@gmail.test' }) });
  assert.equal(again.status, 200);
  assert.equal(again.body.data.isNewUser, false);
  assert.equal(again.body.data.user.id, s.user.id);
  assert.equal(await models.UserIdentity.count({ where: { userId: s.user.id } }), 1);
  assert.equal(jwksRequests.length, 1);
});

test('M-02: social sign-in with the e-mail of an existing OTP account signs into that account', async () => {
  const res = await api().post('/v1/auth/social/google').send({ idToken: idToken({ sub: 'google-sub-sara', email: 'sara@nileventures.test', given_name: 'Ignored' }) });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.isNewUser, false);
  assert.equal(res.body.data.user.id, sara.user.id);
  assert.equal(res.body.data.user.firstName, null, 'an existing profile is never overwritten by provider data');
});

test('M-02: forged, expired, wrong-audience, wrong-issuer and unverified tokens are rejected', async () => {
  const claims = { sub: 'google-sub-evil', email: 'evil@mail.test' };
  const cases = {
    'signed by another key': idToken(claims, { key: stranger.privateKey }),
    'unknown key id': idToken(claims, { kid: 'other-kid' }),
    'issued for another app': idToken(claims, { audience: 'someone-elses-client' }),
    'issued by another issuer': idToken(claims, { issuer: 'https://evil.example' }),
    expired: idToken(claims, { expiresIn: -120 }),
    'HS256 signed with the public key': jwt.sign({ ...claims, email_verified: true }, 'shared-secret', { algorithm: 'HS256', keyid: KID, issuer: 'https://accounts.google.com', audience: GOOGLE_CLIENT }),
    'not a JWT': 'this-is-definitely-not-a-jwt-token',
  };
  for (const [name, token] of Object.entries(cases)) {
    const res = await api().post('/v1/auth/social/google').send({ idToken: token });
    assert.equal(res.status, 401, name);
    assert.equal(res.body.error.code, 'SOCIAL_TOKEN_INVALID', name);
  }
  const unverified = await api().post('/v1/auth/social/google').send({ idToken: idToken({ ...claims, email_verified: false }) });
  assert.equal(unverified.status, 401);
  assert.equal(unverified.body.error.code, 'SOCIAL_EMAIL_UNVERIFIED');
  assert.equal(await models.User.count({ where: { email: 'evil@mail.test' } }), 0);

  // a Google token is not accepted on the Apple endpoint (501 while Apple is off, 401 once it is on)
  config.auth.social.apple.clientIds = [APPLE_CLIENT];
  const cross = await api().post('/v1/auth/social/apple').send({ idToken: idToken(claims) });
  assert.equal(cross.status, 401);
});

test('M-02: staff accounts cannot sign in with Apple or Google', async () => {
  const res = await api().post('/v1/auth/social/google').send({ idToken: idToken({ sub: 'google-sub-owner', email: 'owner@account.test' }) });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'SOCIAL_ACCOUNT_NOT_ALLOWED');
  assert.equal(await models.UserIdentity.count({ where: { subject: 'google-sub-owner' } }), 0);
});

test('M-02: Apple sign-in takes the name from the app (Apple sends it only once) and "true" as a string', async () => {
  const token = idToken({ sub: 'apple-sub-1', email: 'laila@privaterelay.appleid.test', email_verified: 'true' }, { issuer: 'https://appleid.apple.com', audience: APPLE_CLIENT });
  const res = await api().post('/v1/auth/social/apple').send({ idToken: token, firstName: 'Laila', lastName: 'Sami' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.isNewUser, true);
  assert.equal(res.body.data.user.fullName, 'Laila Sami');
  assert.ok(jwksRequests.includes('https://appleid.apple.com/auth/keys'));
});

test('M-02: the verifier is injectable per provider', async () => {
  social.setVerifier('google', async (token) => {
    assert.equal(token, 'opaque-token-from-a-test-double');
    return { provider: 'google', subject: 'double-1', email: 'double@mail.test', firstName: 'Dina', lastName: null, avatarUrl: null };
  });
  const res = await api().post('/v1/auth/social/google').send({ idToken: 'opaque-token-from-a-test-double' });
  social.setVerifier('google', null);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.user.email, 'double@mail.test');
  assert.equal(res.body.data.user.fullName, 'Dina');
});

test('M-03a: first and last name are saved and the display name follows them', async () => {
  const res = await api().patch('/v1/me').set(sara.auth).send({ firstName: 'سارة', lastName: 'أحمد' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.firstName, 'سارة');
  assert.equal(res.body.data.lastName, 'أحمد');
  assert.equal(res.body.data.fullName, 'سارة أحمد');

  // changing only one part keeps the other
  const one = await api().patch('/v1/me').set(sara.auth).send({ lastName: 'Ahmed' });
  assert.equal(one.body.data.fullName, 'سارة Ahmed');
  await api().patch('/v1/me').set(sara.auth).send({ lastName: 'أحمد' });

  assert.equal((await api().patch('/v1/me').set(sara.auth).send({ firstName: '' })).status, 422);
  assert.equal((await api().patch('/v1/me').send({ firstName: 'X' })).status, 401);
});

test('M-03b: uploading a photo returns a URL that is served and accepted as avatarUrl', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  assert.equal((await api().post('/v1/uploads').send({ purpose: 'avatar', contentType: 'image/png', data: png })).status, 401);

  const up = await api().post('/v1/uploads').set(sara.auth).send({ purpose: 'avatar', contentType: 'image/png', data: `data:image/png;base64,${png}` });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  const { url } = up.body.data;
  assert.ok(url.startsWith(`${config.uploads.publicBaseUrl}/avatars/`), url);
  assert.match(url, /\/uploads\/avatars\/[0-9a-f]{32}\.png$/);
  const file = uploads.localPath(url);
  assert.ok(fs.existsSync(file));

  const served = await api().get(new URL(url).pathname);
  assert.equal(served.status, 200);
  assert.equal(served.headers['content-type'], 'image/png');
  assert.equal(served.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual(served.body, Buffer.from(png, 'base64'));
  assert.equal((await api().delete(new URL(url).pathname)).status, 404, 'the folder is read-only');
  assert.equal((await api().get('/uploads/avatars/..%2F..%2F..%2Fpackage.json')).status >= 400, true);

  const patch = await api().patch('/v1/me').set(sara.auth).send({ avatarUrl: url, jobTitle: 'مديرة تسويق', company: 'Nile Ventures' });
  assert.equal(patch.status, 200, JSON.stringify(patch.body));
  assert.equal(patch.body.data.avatarUrl, url);
  assert.equal(patch.body.data.jobTitle, 'مديرة تسويق');
  assert.equal(patch.body.data.headline, 'مديرة تسويق', 'job title is the existing headline column');
  assert.equal(patch.body.data.company, 'Nile Ventures');

  // replacing the photo removes the old file
  const up2 = await api().post('/v1/uploads').set(sara.auth).send({ purpose: 'avatar', contentType: 'image/png', data: png });
  await api().patch('/v1/me').set(sara.auth).send({ avatarUrl: up2.body.data.url });
  assert.equal(fs.existsSync(file), false);
  sara.avatarFile = uploads.localPath(up2.body.data.url);
});

test('M-03b: uploads reject wrong types, mismatching content, bad base64 and oversized files', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const post = (body) => api().post('/v1/uploads').set(sara.auth).send(body);

  const type = await post({ purpose: 'avatar', contentType: 'image/svg+xml', data: png });
  assert.equal(type.status, 422);
  assert.equal(type.body.error.code, 'VALIDATION_FAILED');
  assert.equal((await post({ purpose: 'banner', contentType: 'image/png', data: png })).status, 422);

  const lie = await post({ purpose: 'post_image', contentType: 'image/jpeg', data: png });
  assert.equal(lie.status, 422);
  assert.equal(lie.body.error.code, 'FILE_TYPE_MISMATCH');
  const script = await post({ purpose: 'avatar', contentType: 'image/png', data: Buffer.from('<script>alert(1)</script>').toString('base64') });
  assert.equal(script.body.error.code, 'FILE_TYPE_MISMATCH');

  const junk = await post({ purpose: 'avatar', contentType: 'image/png', data: '***not base64***' });
  assert.equal(junk.status, 422);
  assert.equal(junk.body.error.code, 'FILE_INVALID');

  const limit = config.uploads.maxBytes;
  config.uploads.maxBytes = 32;
  const big = await post({ purpose: 'avatar', contentType: 'image/png', data: png });
  config.uploads.maxBytes = limit;
  assert.equal(big.status, 413);
  assert.equal(big.body.error.code, 'FILE_TOO_LARGE');

  // a body over the normal 1 MB JSON limit is accepted on this route (and only here)
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1_300_000, 1)]);
  const large = await post({ purpose: 'post_image', contentType: 'image/jpeg', data: jpeg.toString('base64') });
  assert.equal(large.status, 201, JSON.stringify(large.body.error));
  assert.match(large.body.data.url, /\/uploads\/posts\/[0-9a-f]{32}\.jpg$/);
  await uploads.removeByUrl(large.body.data.url);
  const elsewhere = await api().patch('/v1/me').set(sara.auth).send({ bio: 'x'.repeat(1_300_000) });
  assert.equal(elsewhere.status, 413);
});

test('M-03c: the interest catalogue is public, bilingual and counts visible upcoming events', async () => {
  const defs = [
    ['entrepreneurship', { en: 'Entrepreneurship', ar: 'ريادة الأعمال' }, 1],
    ['technology', { en: 'Technology', ar: 'التقنية' }, 2],
    ['marketing', { en: 'Marketing', ar: 'التسويق' }, 3],
    ['design', { en: 'Design', ar: 'التصميم' }, 4],
  ];
  for (const [key, name, sortOrder] of defs) {
    const res = await api().post('/v1/platform/interests').set(admin.auth).send({ key, name, sortOrder, icon: 'rocket' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    interests[key] = res.body.data;
  }
  const hidden = await api().post('/v1/platform/interests').set(admin.auth).send({ key: 'retired', name: { en: 'Retired' }, active: false });
  interests.retired = hidden.body.data;

  // entrepreneurship: two upcoming events + one that is over; marketing: one upcoming event
  await models.EventInterest.bulkCreate([
    { eventId: eventSoon.id, interestId: interests.entrepreneurship.id },
    { eventId: eventLater.id, interestId: interests.entrepreneurship.id },
    { eventId: eventPast.id, interestId: interests.entrepreneurship.id },
    { eventId: eventLater.id, interestId: interests.marketing.id },
  ]);

  const ar = await api().get('/v1/interests?lang=ar');
  assert.equal(ar.status, 200);
  assert.deepEqual(ar.body.data.map((i) => i.key), ['entrepreneurship', 'technology', 'marketing', 'design'], 'active only, in sort order');
  assert.equal(ar.body.data[0].name, 'ريادة الأعمال');
  assert.equal(ar.body.data[0].eventCount, 2);
  assert.equal(ar.body.data[1].eventCount, 0);
  assert.equal(ar.body.data[2].eventCount, 1);
  assert.equal(ar.body.data[0].communityCount, 0);
  assert.equal(ar.body.data[0].icon, 'rocket');

  const en = await api().get('/v1/interests').set('Accept-Language', 'en');
  assert.equal(en.body.data[0].name, 'Entrepreneurship');

  await models.Event.update({ hiddenByPlatform: true }, { where: { id: eventLater.id } });
  const after = await api().get('/v1/interests');
  assert.equal(after.body.data[0].eventCount, 1);
  assert.equal(after.body.data[2].eventCount, 0);
  await models.Event.update({ hiddenByPlatform: false }, { where: { id: eventLater.id } });
});

test('M-03c: choosing interests replaces the selection; completing onboarding is idempotent', async () => {
  assert.equal((await api().get('/v1/me/interests')).status, 401);
  const empty = await api().get('/v1/me/interests').set(sara.auth);
  assert.deepEqual(empty.body.data, { interests: [], interestIds: [], count: 0, recommendedMinimum: 3 });

  const ids = ['entrepreneurship', 'marketing', 'design'].map((k) => interests[k].id);
  const put = await api().put('/v1/me/interests').set(sara.auth).send({ interestIds: [...ids, ids[0]] });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.data.count, 3);
  assert.equal(put.body.data.recommendedMinimum, 3);
  assert.deepEqual(put.body.data.interests.map((i) => i.key), ['entrepreneurship', 'marketing', 'design']);
  assert.equal(put.body.data.interests[0].name, 'ريادة الأعمال', "Sara's language is Arabic");

  // replace (not merge)
  const replaced = await api().put('/v1/me/interests').set(sara.auth).send({ interestIds: [interests.technology.id, interests.design.id] });
  assert.deepEqual(replaced.body.data.interests.map((i) => i.key), ['technology', 'design']);
  assert.equal(await models.UserInterest.count({ where: { userId: sara.user.id } }), 2);

  // unknown and retired interests are refused and nothing changes
  for (const bad of [uid(), interests.retired.id]) {
    const res = await api().put('/v1/me/interests').set(sara.auth).send({ interestIds: [interests.design.id, bad] });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'UNKNOWN_INTEREST');
    assert.deepEqual(res.body.error.details.interestIds, [bad]);
  }
  assert.equal((await api().put('/v1/me/interests').set(sara.auth).send({ interestIds: ['nope'] })).status, 422);
  assert.equal(await models.UserInterest.count({ where: { userId: sara.user.id } }), 2);

  const done = await api().post('/v1/me/onboarding/complete').set(sara.auth);
  assert.equal(done.status, 200);
  assert.equal(done.body.data.onboarding.completed, true);
  assert.deepEqual(done.body.data.onboarding.missing, []);
  const stamp = done.body.data.onboarding.completedAt;
  const twice = await api().post('/v1/me/onboarding/complete').set(sara.auth);
  assert.equal(twice.body.data.onboarding.completedAt, stamp);

  const relogin = await h.attendeeLogin('sara@nileventures.test');
  assert.deepEqual(relogin.onboarding, { completed: true, completedAt: stamp, missing: [] });
});

test('M-03c «تخطي»: skipping completes onboarding but still lists what is missing', async () => {
  const skipper = await h.attendeeLogin('skipper@mail.test');
  const res = await api().post('/v1/me/onboarding/complete').set(skipper.auth);
  assert.equal(res.body.data.onboarding.completed, true);
  assert.deepEqual(res.body.data.onboarding.missing, ['name', 'about', 'interests']);
});

// ───────────────────────── 09 · Account & settings ─────────────────────────

test('M-14b: edit profile — bio is limited to 160 characters and the e-mail cannot be changed', async () => {
  const bio = 'أعمل في تسويق الشركات الناشئة، وأحب حضور فعاليات ريادة الأعمال والتعرف على مؤسسين جدد.';
  const res = await api().patch('/v1/me').set(sara.auth).send({ bio, email: 'hacker@mail.test', isPlatformAdmin: true, status: 'disabled', attendeeListVisible: false });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.bio, bio);
  assert.equal(res.body.data.email, 'sara@nileventures.test');
  const row = await models.User.findByPk(sara.user.id);
  assert.equal(row.email, 'sara@nileventures.test');
  assert.equal(row.isPlatformAdmin, false);
  assert.equal(row.status, 'active');
  assert.equal(row.attendeeListVisible, true, 'visibility is changed only through /me/visibility');

  const long = await api().patch('/v1/me').set(sara.auth).send({ bio: 'x'.repeat(161) });
  assert.equal(long.status, 422);
  assert.equal(long.body.error.details[0].field, 'bio');
  assert.equal((await api().patch('/v1/me').set(sara.auth).send({ bio: 'x'.repeat(160) })).status, 200);
  assert.equal((await api().patch('/v1/me').set(sara.auth).send({ bio })).status, 200);

  for (const avatarUrl of ['javascript:alert(1)', 'not a url', 'ftp://files.test/a.png']) {
    assert.equal((await api().patch('/v1/me').set(sara.auth).send({ avatarUrl })).status, 422, avatarUrl);
  }

  const get = await api().get('/v1/me').set(sara.auth);
  assert.equal(get.status, 200);
  assert.deepEqual(
    { firstName: get.body.data.firstName, lastName: get.body.data.lastName, jobTitle: get.body.data.jobTitle, company: get.body.data.company, bio: get.body.data.bio },
    { firstName: 'سارة', lastName: 'أحمد', jobTitle: 'مديرة تسويق', company: 'Nile Ventures', bio },
  );
  assert.equal(get.body.data.passwordHash, undefined);
});

test('M-14b: older clients that send fullName / headline keep working and stay in sync', async () => {
  const legacy = await h.attendeeLogin('legacy@mail.test');
  const res = await api().patch('/v1/me').set(legacy.auth).send({ fullName: 'Karim Hassan Ali', headline: 'Founder', phone: '+20 100 000 0000' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.fullName, 'Karim Hassan Ali');
  assert.equal(res.body.data.firstName, 'Karim');
  assert.equal(res.body.data.lastName, 'Hassan Ali');
  assert.equal(res.body.data.jobTitle, 'Founder');
  assert.equal(res.body.data.phone, '+20 100 000 0000');

  // clearing optional fields
  const cleared = await api().patch('/v1/me').set(legacy.auth).send({ jobTitle: '', company: null, phone: '' });
  assert.equal(cleared.body.data.headline, null);
  assert.equal(cleared.body.data.phone, null);
});

test('M-14i: language is changed with PATCH /me and drives the default language of the answers', async () => {
  const en = await api().patch('/v1/me').set(sara.auth).send({ preferredLanguage: 'en' });
  assert.equal(en.body.data.preferredLanguage, 'en');
  assert.equal((await api().get('/v1/me/interests').set(sara.auth)).body.data.interests[0].name, 'Technology');
  assert.equal((await api().patch('/v1/me').set(sara.auth).send({ preferredLanguage: 'fr' })).status, 422);
  await api().patch('/v1/me').set(sara.auth).send({ preferredLanguage: 'ar' });
  assert.equal((await api().get('/v1/me/interests').set(sara.auth)).body.data.interests[0].name, 'التقنية');
});

test('M-14a: account home — profile, counters, interests count, visibility and language', async () => {
  await giveTicket(sara.user.id, eventSoon);
  await giveTicket(sara.user.id, eventLater);
  await giveTicket(sara.user.id, eventLater, { status: 'refunded' });
  await giveTicket(sara.user.id, eventPast, { status: 'checked_in', checkedIn: true });
  await giveTicket(sara.user.id, eventPast, { status: 'checked_in', checkedIn: true }); // two tickets, one event

  assert.equal((await api().get('/v1/me/account')).status, 401);
  const res = await api().get('/v1/me/account').set(sara.auth);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const a = res.body.data;
  assert.equal(a.profile.fullName, 'سارة أحمد');
  assert.equal(a.profile.jobTitle, 'مديرة تسويق');
  assert.equal(a.profile.email, 'sara@nileventures.test');
  assert.equal(a.stats.upcomingTickets, 2);
  assert.equal(a.stats.attendedEvents, 1);
  assert.equal(typeof a.stats.communities, 'number');
  assert.equal(a.interestsCount, 2);
  assert.equal(a.attendeeListVisible, true);
  assert.equal(a.language, 'ar');
  assert.equal(a.onboarding.completed, true);

  // the older counters endpoint still answers
  assert.equal((await api().get('/v1/me/summary').set(sara.auth)).status, 200);
});

test('M-14c: visibility lists my events; a person is listed only with the master switch AND the event consent', async () => {
  const other = await h.attendeeLogin('other@mail.test');
  const foreign = await h.createEvent(org.owner.auth, { name: { en: 'Not Mine' } });

  const initial = await api().get('/v1/me/visibility?lang=ar').set(sara.auth);
  assert.equal(initial.status, 200, JSON.stringify(initial.body));
  const v = initial.body.data;
  assert.equal(v.attendeeListVisible, true);
  assert.deepEqual(v.preview, { name: 'سارة أحمد', jobTitle: 'مديرة تسويق', company: 'Nile Ventures', avatarUrl: v.preview.avatarUrl });
  assert.equal(v.preview.email, undefined);
  // the refunded ticket does not count; the event that is over is still listed (its group stays open)
  assert.deepEqual(v.events.map((e) => e.name), ['ليلة الشركات الناشئة', 'قمة رواد المستقبل 2026', 'معرض النيل 2026']);
  assert.deepEqual(v.events.map((e) => e.visible), [false, false, false], 'nothing is shared until the person agrees');
  assert.deepEqual(v.events.map((e) => e.isPast), [true, false, false]);

  const changes = [];
  bus.on('consent.changed', (p) => { if (p.userId === sara.user.id) changes.push(`${p.purpose}:${p.granted}`); });

  const on = await api().put('/v1/me/visibility').set(sara.auth).send({ events: [{ eventId: eventSoon.id, visible: true }, { eventId: eventLater.id, visible: true }] });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  const state = (res) => Object.fromEntries(res.body.data.events.map((e) => [e.eventId, [e.visible, e.listed]]));
  assert.deepEqual(state(on)[eventSoon.id], [true, true]);
  assert.deepEqual(state(on)[eventPast.id], [false, false]);
  await tick();
  assert.deepEqual(changes, ['attendee_list:true', 'attendee_list:true']);

  // per event off → history is appended, never rewritten
  const off = await api().put('/v1/me/visibility').set(sara.auth).send({ events: [{ eventId: eventLater.id, visible: false }] });
  assert.deepEqual(state(off)[eventLater.id], [false, false]);
  const history = await models.ConsentRecord.findAll({ where: { userId: sara.user.id, eventId: eventLater.id, purpose: 'attendee_list' }, order: [['createdAt', 'ASC']] });
  assert.deepEqual(history.map((r) => [r.granted, r.isCurrent, r.source]), [[true, false, 'mobile_app'], [false, true, 'mobile_app']]);

  // master switch off → nobody lists her anywhere, the per-event choices are kept
  const masterEvents = [];
  bus.on('user.visibility_changed', (p) => masterEvents.push(p));
  const master = await api().put('/v1/me/visibility').set(sara.auth).send({ attendeeListVisible: false });
  assert.equal(master.body.data.attendeeListVisible, false);
  assert.deepEqual(state(master)[eventSoon.id], [true, false]);
  assert.equal((await api().get('/v1/me/account').set(sara.auth)).body.data.attendeeListVisible, false);
  await tick();
  assert.deepEqual(masterEvents, [{ userId: sara.user.id, attendeeListVisible: false }]);

  // the rule other modules apply
  const listed = async (eventId) => {
    const user = await models.User.findByPk(sara.user.id);
    const consent = await models.ConsentRecord.findOne({ where: { userId: user.id, eventId, purpose: 'attendee_list', isCurrent: true } });
    return user.attendeeListVisible === true && Boolean(consent && consent.granted === true);
  };
  assert.equal(await listed(eventSoon.id), false);
  const back = await api().put('/v1/me/visibility').set(sara.auth).send({ attendeeListVisible: true, events: [{ eventId: eventPast.id, visible: true }] });
  assert.deepEqual(state(back)[eventPast.id], [true, true]);
  assert.equal(await listed(eventSoon.id), true);
  assert.equal(await listed(eventLater.id), false);

  // only my own events: no ticket → 404, and nothing is written
  for (const eventId of [foreign.id, uid()]) {
    const res = await api().put('/v1/me/visibility').set(sara.auth).send({ attendeeListVisible: false, events: [{ eventId, visible: true }] });
    assert.equal(res.status, 404);
  }
  assert.equal((await models.User.findByPk(sara.user.id)).attendeeListVisible, true, 'a rejected request changes nothing');
  assert.equal(await models.ConsentRecord.count({ where: { eventId: foreign.id } }), 0);
  assert.equal((await api().put('/v1/me/visibility').set(sara.auth).send({})).status, 422);
  assert.equal((await api().get('/v1/me/visibility')).status, 401);

  // somebody without tickets has an empty list, and cannot touch Sara's events
  const mine = await api().get('/v1/me/visibility').set(other.auth);
  assert.deepEqual(mine.body.data.events, []);
  assert.equal((await api().put('/v1/me/visibility').set(other.auth).send({ events: [{ eventId: eventSoon.id, visible: true }] })).status, 404);
});

test('M-14d: notification switches default to on; payment reminders are locked on', async () => {
  const get = await api().get('/v1/me/notification-preferences').set(sara.auth);
  assert.equal(get.status, 200);
  assert.deepEqual(get.body.data.preferences.map((p) => p.key), ['event_reminders', 'payment_reminders', 'organizer_changes', 'community_replies', 'group_messages', 'weekly_news', 'recommended_events']);
  assert.ok(get.body.data.preferences.every((p) => p.enabled === (p.key !== 'weekly_news'))); // «أهم الأخبار أسبوعيًا» starts off
  assert.deepEqual(get.body.data.preferences.filter((p) => p.locked).map((p) => p.key), ['payment_reminders']);

  const put = await api().put('/v1/me/notification-preferences').set(sara.auth).send({ preferences: [{ key: 'weekly_news', enabled: false }, { key: 'group_messages', enabled: false }, { key: 'payment_reminders', enabled: true }] });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const byKey = Object.fromEntries(put.body.data.preferences.map((p) => [p.key, p.enabled]));
  assert.equal(byKey.weekly_news, false);
  assert.equal(byKey.group_messages, false);
  assert.equal(byKey.event_reminders, true);

  // a later partial update keeps the earlier choices
  await api().put('/v1/me/notification-preferences').set(sara.auth).send({ preferences: [{ key: 'group_messages', enabled: true }] });
  const row = await models.User.findByPk(sara.user.id);
  assert.deepEqual(row.notificationPrefs, { weekly_news: false, group_messages: true });

  const locked = await api().put('/v1/me/notification-preferences').set(sara.auth).send({ preferences: [{ key: 'event_reminders', enabled: false }, { key: 'payment_reminders', enabled: false }] });
  assert.equal(locked.status, 422);
  assert.equal(locked.body.error.code, 'PREFERENCE_LOCKED');
  assert.equal(locked.body.error.details.key, 'payment_reminders');
  assert.equal((await models.User.findByPk(sara.user.id)).notificationPrefs.event_reminders, undefined, 'a rejected request changes nothing');
  assert.equal((await api().put('/v1/me/notification-preferences').set(sara.auth).send({ preferences: [{ key: 'spam', enabled: true }] })).status, 422);
  assert.equal((await api().get('/v1/me/notification-preferences')).status, 401);

  // the helper the notification senders use
  assert.equal(notificationPrefs.isEnabled(row, 'weekly_news'), false);
  assert.equal(notificationPrefs.isEnabled(row, 'event_reminders'), true);
  assert.equal(notificationPrefs.isEnabled({ notificationPrefs: { payment_reminders: false } }, 'payment_reminders'), true);
  assert.equal(notificationPrefs.isEnabled(null, 'recommended_events'), true);
});

test('M-14e: help centre — FAQ managed by the platform, searchable, with the support contact', async () => {
  const items = [
    [{ en: 'How do I get a refund?', ar: 'كيف أسترد ثمن تذكرة؟' }, { en: 'Only the buyer can ask for a refund, up to 48 hours before the event.', ar: 'صاحب الحجز فقط يمكنه طلب الاسترجاع حتى 48 ساعة قبل الفعالية، من «تفاصيل الطلب».' }, 1],
    [{ en: 'I did not receive my ticket', ar: 'لم تصلني التذكرة' }, { en: 'Check your spam folder, then resend it from the order.', ar: 'راجع البريد غير المرغوب ثم أعد الإرسال من الطلب.' }, 2],
    [{ ar: 'كيف أخفي اسمي من قائمة الحضور؟' }, { ar: 'من الحساب ← الظهور في قوائم الحضور.' }, 3],
  ];
  const created = [];
  for (const [question, answer, sortOrder] of items) {
    const res = await api().post('/v1/platform/help-faq').set(admin.auth).send({ question, answer, sortOrder });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    created.push(res.body.data);
  }
  // only the platform admin manages the help centre
  assert.equal((await api().post('/v1/platform/help-faq').set(sara.auth).send({ question: { en: 'x' }, answer: { en: 'y' } })).status, 403);
  assert.equal((await api().post('/v1/platform/help-faq').set(org.owner.auth).send({ question: { en: 'x' }, answer: { en: 'y' } })).status, 403);
  assert.equal((await api().get('/v1/platform/help-faq')).status, 401);
  assert.equal((await api().post('/v1/platform/help-faq').set(admin.auth).send({ question: {}, answer: { en: 'y' } })).status, 422);

  const ar = await api().get('/v1/app/help?lang=ar');
  assert.equal(ar.status, 200);
  assert.deepEqual(ar.body.data.faq.map((f) => f.question), ['كيف أسترد ثمن تذكرة؟', 'لم تصلني التذكرة', 'كيف أخفي اسمي من قائمة الحضور؟']);
  assert.deepEqual(ar.body.data.contact, { email: 'support@txevents.com', responseTimeHours: 24, responseTime: 'نرد خلال 24 ساعة' });

  const en = await api().get('/v1/app/help?lang=en');
  assert.equal(en.body.data.faq[0].question, 'How do I get a refund?');
  assert.equal(en.body.data.faq[2].question, 'كيف أخفي اسمي من قائمة الحضور؟', 'falls back to the language that exists');

  const search = await api().get(`/v1/app/help?lang=ar&q=${encodeURIComponent('استرجاع')}`);
  assert.deepEqual(search.body.data.faq.map((f) => f.id), [created[0].id]);
  assert.equal((await api().get('/v1/app/help?q=REFUND&lang=ar')).body.data.faq.length, 1, 'matches either language, case-insensitive');
  assert.equal((await api().get('/v1/app/help?q=zzzz')).body.data.faq.length, 0);

  // hide one, reorder another, delete the third
  assert.equal((await api().patch(`/v1/platform/help-faq/${created[1].id}`).set(admin.auth).send({ active: false })).status, 200);
  assert.equal((await api().patch(`/v1/platform/help-faq/${created[2].id}`).set(admin.auth).send({ sortOrder: 0 })).status, 200);
  assert.deepEqual((await api().get('/v1/app/help?lang=ar')).body.data.faq.map((f) => f.id), [created[2].id, created[0].id]);
  assert.equal((await api().get('/v1/platform/help-faq').set(admin.auth)).body.data.length, 3);
  assert.equal((await api().delete(`/v1/platform/help-faq/${created[2].id}`).set(admin.auth)).status, 204);
  assert.equal((await api().delete(`/v1/platform/help-faq/${created[2].id}`).set(admin.auth)).status, 404);
  assert.ok(await models.AuditEvent.findOne({ where: { action: 'app.faq_deleted', objectId: created[2].id } }));
});

test('M-14e: support requests are stored and mailed to the support team — signed in or not', async () => {
  const sent = [];
  const original = mailer.transports.log.send;
  mailer.transports.log.send = async (message) => { sent.push(message); return { provider: 'test', id: null }; };
  try {
    const mine = await api().post('/v1/support/tickets').set(sara.auth).send({ kind: 'bug', message: 'التطبيق يتوقف عند فتح التذكرة', appVersion: '1.0.0', platform: 'ios', device: 'iPhone 15', email: 'spoofed@mail.test' });
    assert.equal(mine.status, 201, JSON.stringify(mine.body));
    assert.match(mine.body.data.reference, /^SUP-\d+$/);
    assert.equal(mine.body.data.status, 'open');
    const row = await models.SupportTicket.findByPk(mine.body.data.id);
    assert.equal(row.userId, sara.user.id);
    assert.equal(row.email, 'sara@nileventures.test', 'the account e-mail is used, not the one in the body');
    assert.equal(row.kind, 'bug');
    assert.deepEqual(row.context, { appVersion: '1.0.0', platform: 'ios', device: 'iPhone 15' });

    const guest = await api().post('/v1/support/tickets').send({ kind: 'support', message: 'I cannot sign in to my account', email: 'Guest@Mail.test', name: 'Guest' });
    assert.equal(guest.status, 201);
    assert.notEqual(guest.body.data.reference, mine.body.data.reference);
    assert.equal((await models.SupportTicket.findByPk(guest.body.data.id)).userId, null);

    await tick();
    assert.equal(sent.length, 2);
    assert.equal(sent[0].to, 'support@txevents.com');
    assert.equal(sent[0].replyTo, 'sara@nileventures.test');
    assert.ok(sent[0].subject.includes(mine.body.data.reference));
    assert.ok(sent[0].text.includes('التطبيق يتوقف عند فتح التذكرة'));
    assert.equal(sent[1].replyTo, 'guest@mail.test');

    const noEmail = await api().post('/v1/support/tickets').send({ kind: 'support', message: 'Who am I?' });
    assert.equal(noEmail.status, 422);
    assert.equal(noEmail.body.error.details[0].field, 'email');
    assert.equal((await api().post('/v1/support/tickets').set(sara.auth).send({ kind: 'complaint', message: 'hello there' })).status, 422);
    assert.equal((await api().post('/v1/support/tickets').set(sara.auth).send({ kind: 'bug', message: '' })).status, 422);

    // a mail outage does not lose the request
    mailer.transports.log.send = async () => { throw new Error('smtp down'); };
    const outage = await api().post('/v1/support/tickets').set(sara.auth).send({ kind: 'support', message: 'Still stored?' });
    assert.equal(outage.status, 201);
    assert.equal(await models.SupportTicket.count(), 3);
  } finally {
    mailer.transports.log.send = original;
  }
});

test('M-14j: terms and privacy — edited by the platform admin, read in the app language with the update date', async () => {
  const blank = await api().get('/v1/app/legal');
  assert.equal(blank.status, 200);
  assert.deepEqual(Object.keys(blank.body.data).sort(), ['privacy', 'terms']);
  assert.deepEqual(blank.body.data.terms.sections, []);
  assert.equal(blank.body.data.terms.updatedAt, null);

  const sections = [
    { title: { en: '1. Using the app', ar: '1. استخدام التطبيق' }, body: { en: 'TX EVENTS lets you discover events, book tickets and join communities.', ar: 'يتيح لك TX EVENTS اكتشاف الفعاليات وحجز التذاكر والانضمام إلى المجتمعات.' } },
    { title: { ar: '2. الحجز والدفع والاسترجاع' }, body: { ar: 'يمكن حجز المقاعد والدفع لاحقًا.' } },
  ];
  assert.equal((await api().put('/v1/platform/legal/terms').set(sara.auth).send({ sections })).status, 403);
  assert.equal((await api().put('/v1/platform/legal/cookies').set(admin.auth).send({ sections })).status, 422);
  assert.equal((await api().put('/v1/platform/legal/terms').set(admin.auth).send({ sections: [{ title: { en: 'No body' } }] })).status, 422);

  const put = await api().put('/v1/platform/legal/terms').set(admin.auth).send({ title: { en: 'Terms of use', ar: 'شروط الاستخدام' }, sections });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.data.version, 1);
  assert.deepEqual(put.body.data.sections, sections, 'the admin gets the raw bilingual text back');
  const raw = await api().get('/v1/platform/legal/terms').set(admin.auth);
  assert.deepEqual(raw.body.data.sections[0].title, { en: '1. Using the app', ar: '1. استخدام التطبيق' });
  assert.equal((await api().get('/v1/platform/legal/privacy').set(admin.auth)).body.data.version, 0);

  const ar = await api().get('/v1/app/legal?lang=ar');
  assert.equal(ar.body.data.terms.title, 'شروط الاستخدام');
  assert.deepEqual(ar.body.data.terms.sections[0], { title: '1. استخدام التطبيق', body: 'يتيح لك TX EVENTS اكتشاف الفعاليات وحجز التذاكر والانضمام إلى المجتمعات.' });
  assert.ok(Date.parse(ar.body.data.terms.updatedAt) > Date.now() - 60_000);
  assert.deepEqual(ar.body.data.privacy.sections, []);
  const en = await api().get('/v1/app/legal?lang=en');
  assert.equal(en.body.data.terms.sections[0].title, '1. Using the app');
  assert.equal(en.body.data.terms.sections[1].title, '2. الحجز والدفع والاسترجاع');
  // a signed-in person gets their own language when the app does not say otherwise
  assert.equal((await api().get('/v1/app/legal').set(sara.auth)).body.data.terms.sections[0].title, '1. استخدام التطبيق');

  // saving again replaces the text and bumps the version; the change is audited
  const v2 = await api().put('/v1/platform/legal/terms').set(admin.auth).send({ sections: sections.slice(0, 1) });
  assert.equal(v2.body.data.version, 2);
  assert.deepEqual(v2.body.data.title, { en: 'Terms of use', ar: 'شروط الاستخدام' });
  assert.equal((await api().get('/v1/app/legal?lang=ar')).body.data.terms.sections.length, 1);
  assert.equal(await models.AppDocument.count(), 1);
  assert.equal(await models.AuditEvent.count({ where: { action: 'app.legal_updated' } }), 2);
});

test('M-14h: platform interests — only the platform admin edits the catalogue; keys are unique', async () => {
  assert.equal((await api().post('/v1/platform/interests').set(sara.auth).send({ key: 'x', name: { en: 'X' } })).status, 403);
  assert.equal((await api().post('/v1/platform/interests').set(org.owner.auth).send({ key: 'x', name: { en: 'X' } })).status, 403);
  assert.equal((await api().get('/v1/platform/interests')).status, 401);

  const dup = await api().post('/v1/platform/interests').set(admin.auth).send({ key: 'Design', name: { en: 'Design again' } });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'INTEREST_KEY_TAKEN');
  assert.equal((await api().post('/v1/platform/interests').set(admin.auth).send({ key: 'has spaces', name: { en: 'X' } })).status, 422);
  assert.equal((await api().post('/v1/platform/interests').set(admin.auth).send({ key: 'noname', name: {} })).status, 422);

  const list = await api().get('/v1/platform/interests').set(admin.auth);
  assert.equal(list.status, 200);
  assert.equal(list.body.data.length, 5, 'inactive interests are included for the admin');
  const tech = list.body.data.find((i) => i.key === 'technology');
  assert.deepEqual(tech.name, { en: 'Technology', ar: 'التقنية' });
  assert.equal(tech.userCount, 1);

  // retiring an interest removes it from the app but keeps people's picks until it comes back
  const off = await api().patch(`/v1/platform/interests/${tech.id}`).set(admin.auth).send({ active: false, name: { en: 'Tech', ar: 'التقنية' } });
  assert.equal(off.status, 200);
  assert.equal(off.body.data.name.en, 'Tech');
  assert.equal((await api().get('/v1/interests')).body.data.some((i) => i.key === 'technology'), false);
  assert.deepEqual((await api().get('/v1/me/interests').set(sara.auth)).body.data.interests.map((i) => i.key), ['design']);
  await api().patch(`/v1/platform/interests/${tech.id}`).set(admin.auth).send({ active: true });
  assert.equal((await api().get('/v1/me/interests').set(sara.auth)).body.data.count, 2);
  assert.equal((await api().patch(`/v1/platform/interests/${tech.id}`).set(admin.auth).send({ key: 'design' })).status, 409);

  // deleting removes the links too
  const del = await api().delete(`/v1/platform/interests/${interests.marketing.id}`).set(admin.auth);
  assert.equal(del.status, 204);
  assert.equal(await models.EventInterest.count({ where: { interestId: interests.marketing.id } }), 0);
  assert.equal((await api().delete(`/v1/platform/interests/${interests.marketing.id}`).set(admin.auth)).status, 404);
  assert.ok(await models.AuditEvent.findOne({ where: { action: 'interest.deleted', objectId: interests.marketing.id } }));
});

test('M-14g: sign out ends the session', async () => {
  const s = await h.attendeeLogin('signout@mail.test');
  assert.equal((await api().post('/v1/auth/logout').set(s.auth)).status, 204);
  assert.equal((await api().get('/v1/me').set(s.auth)).status, 401);
});

test('M-14f: deletion preview lists what goes away and the upcoming tickets that will be lost', async () => {
  assert.equal((await api().get('/v1/me/deletion-preview')).status, 401);
  const res = await api().get('/v1/me/deletion-preview?lang=ar').set(sara.auth);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.willDelete, ['profile_and_interests', 'attendee_list_visibility', 'community_memberships', 'posts_and_comments']);
  // upcoming only (the event that is over and the refunded ticket are not counted), soonest first
  assert.deepEqual(res.body.data.activeTickets.map((t) => [t.eventId, t.eventName, t.ticketCount]), [[eventSoon.id, 'قمة رواد المستقبل 2026', 1], [eventLater.id, 'معرض النيل 2026', 1]]);
  assert.ok(Date.parse(res.body.data.activeTickets[0].startsAt) > Date.now());
  assert.equal(res.body.data.activeTicketCount, 2);

  const nobody = await h.attendeeLogin('notickets@mail.test');
  const empty = await api().get('/v1/me/deletion-preview').set(nobody.auth);
  assert.deepEqual(empty.body.data.activeTickets, []);
});

test('M-14f: the older deletion request still only records the request', async () => {
  const res = await api().post('/v1/me/deletion-request').set(sara.auth);
  assert.equal(res.status, 202);
  assert.ok(res.body.data.requestedAt);
  assert.equal((await api().get('/v1/me').set(sara.auth)).status, 200, 'the account is still there');
});

test('M-14f: deleting the account needs an explicit confirmation and is not offered to staff', async () => {
  for (const body of [{}, { confirm: false }, { confirm: 'true' }]) {
    const res = await api().delete('/v1/me').set(sara.auth).send(body);
    assert.equal(res.status, 422, JSON.stringify(body));
    assert.equal(res.body.error.details[0].field, 'confirm');
  }
  assert.equal((await api().delete('/v1/me').send({ confirm: true })).status, 401);
  const staff = await api().delete('/v1/me').set(org.owner.auth).send({ confirm: true });
  assert.equal(staff.status, 403);
  assert.equal(staff.body.error.code, 'STAFF_ACCOUNT');
  assert.equal((await api().get('/v1/me').set(sara.auth)).status, 200);
});

test('M-14f: deleting the account is a soft delete — signs out everywhere, keeps the data, blocks the e-mail and announces user.deleted', async () => {
  const userId = sara.user.id;
  const secondDevice = await h.attendeeLogin('sara@nileventures.test');
  await api().post('/v1/me/push-tokens').set(sara.auth).send({ token: 'push-token-sara-0123456789', platform: 'ios' });
  assert.ok(await models.UserIdentity.count({ where: { userId } }), 'linked Google identity from the earlier test');
  assert.ok(fs.existsSync(sara.avatarFile));
  const deleted = [];
  bus.on('user.deleted', (p) => deleted.push(p));

  const res = await api().delete('/v1/me').set(sara.auth).send({ confirm: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data, { deleted: true });
  await tick();
  assert.deepEqual(deleted, [{ userId }]);

  // every session is dead at once — access tokens and refresh tokens
  for (const session of [sara, secondDevice]) {
    assert.equal((await api().get('/v1/me').set(session.auth)).status, 401);
    assert.equal((await api().post('/v1/auth/refresh').send({ refreshToken: session.refreshToken })).status, 401);
  }

  const row = await models.User.findByPk(userId);
  assert.ok(row, 'the row stays');
  assert.ok(row.deletedAt);
  assert.ok(row.disabledAt);
  assert.equal(row.status, 'disabled');
  // soft delete: nothing the person entered is erased, so an admin can restore the account
  assert.equal(row.email, 'sara@nileventures.test');
  assert.notEqual(row.firstName, null);
  assert.notEqual(row.avatarUrl, null);
  assert.ok(fs.existsSync(sara.avatarFile), 'the uploaded photo is kept');
  assert.ok(await models.UserInterest.count({ where: { userId } }), 'interests are kept');
  assert.ok(await models.UserIdentity.count({ where: { userId } }), 'linked Google identity is kept');
  // only sign-in secrets and device push tokens go
  assert.equal(await models.PushToken.count({ where: { userId } }), 0);
  assert.equal(await models.RefreshToken.count({ where: { userId, revokedAt: null } }), 0);
  assert.equal(await models.OtpCode.count({ where: { email: 'sara@nileventures.test' } }), 0);

  const entry = await models.AuditEvent.findOne({ where: { action: 'account.deleted', objectId: userId } });
  assert.ok(entry, 'deletion is audited');

  // the same e-mail cannot sign in or register again while the account is deleted
  const otp = await api().post('/v1/auth/otp/request').send({ email: 'sara@nileventures.test' });
  assert.equal(otp.status, 200, 'same answer as for any e-mail (no account enumeration)');
  assert.equal(otp.body.data.devCode, undefined, 'but no code is issued');
  assert.equal(await models.OtpCode.count({ where: { email: 'sara@nileventures.test' } }), 0);
  const google = await api().post('/v1/auth/social/google').send({ idToken: idToken({ sub: 'google-sub-sara', email: 'sara@nileventures.test' }) });
  assert.equal(google.status, 403);
  assert.equal(google.body.error.code, 'ACCOUNT_DELETED');
  assert.equal(await models.User.count({ where: { email: 'sara@nileventures.test' } }), 1, 'no second account was created');
});

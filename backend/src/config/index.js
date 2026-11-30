'use strict';

/**
 * Central configuration. EVERYTHING that comes from the environment is read here — the rest of the
 * code base imports `config` and never touches `process.env` directly.
 */
require('dotenv').config({ quiet: true });
const { randomBytes } = require('node:crypto');

const env = process.env;

const bool = (v, d = false) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));
const int = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : parseInt(v, 10));
const list = (v, d = []) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : d);

const nodeEnv = env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';
const isTest = nodeEnv === 'test';
const paymentProvider = env.PAYMENT_PROVIDER || 'mock';

const config = {
  env: nodeEnv,
  isProd,
  isTest,
  port: int(env.PORT, 4000),
  appBaseUrl: env.APP_BASE_URL || `http://localhost:${int(env.PORT, 4000)}`,
  corsOrigins: list(env.CORS_ORIGINS, ['http://localhost:3000', 'http://localhost:5173']),
  trustProxyHops: Math.max(0, int(env.TRUST_PROXY_HOPS, 0)),
  logLevel: env.LOG_LEVEL || (isTest ? 'silent' : 'info'),

  db: {
    url: env.DATABASE_URL || '',
    host: env.DB_HOST || 'localhost',
    port: int(env.DB_PORT, 5432),
    name: env.DB_NAME || 'tx_events',
    user: env.DB_USER || 'tx_events',
    password: env.DB_PASSWORD || '',
    ssl: bool(env.DB_SSL, false),
    poolMax: int(env.DB_POOL_MAX, 10),
    logging: bool(env.DB_LOGGING, false),
  },

  auth: {
    accessSecret: env.JWT_ACCESS_SECRET || 'dev-only-access-secret-change-me-please-0123456789',
    issuer: env.JWT_ISSUER || 'tx-events',
    accessTtl: env.ACCESS_TOKEN_TTL || '15m',
    refreshTtlDaysAttendee: int(env.REFRESH_TOKEN_TTL_DAYS_ATTENDEE, 30),
    refreshTtlDaysStaff: int(env.REFRESH_TOKEN_TTL_DAYS_STAFF, 7),
    bcryptRounds: int(env.BCRYPT_ROUNDS, isTest ? 4 : 12),
    maxFailedLogins: int(env.MAX_FAILED_LOGINS, 5),
    lockoutMinutes: int(env.LOCKOUT_MINUTES, 15),
    otpTtlMinutes: int(env.OTP_TTL_MINUTES, 10),
    otpMaxAttempts: int(env.OTP_MAX_ATTEMPTS, 5),
    passwordResetTtlMinutes: int(env.PASSWORD_RESET_TTL_MINUTES, 30),
    inviteTtlHours: int(env.INVITE_TTL_HOURS, 72),
    exposeDevSecrets: bool(env.EXPOSE_DEV_SECRETS, false) && !isProd,
    /** M-02c «resend timer»: a new code can be requested this long after the previous one. */
    otpResendSeconds: int(env.OTP_RESEND_SECONDS, 60),
    /** Social sign-in (M-02): OAuth client ids whose ID tokens we accept (`aud`). Empty list = provider disabled (501). */
    social: {
      google: { clientIds: list(env.GOOGLE_CLIENT_IDS) },
      apple: { clientIds: list(env.APPLE_CLIENT_IDS) },
      jwksCacheMinutes: int(env.SOCIAL_JWKS_CACHE_MINUTES, 60),
    },
  },

  /** Image uploads (POST /v1/uploads): avatars and community post images, stored under storage/uploads. */
  uploads: {
    maxBytes: Math.round(Number(env.UPLOAD_MAX_MB || 5) * 1024 * 1024) || 5 * 1024 * 1024,
    /** Public URL prefix the stored files are served from (GET /uploads/...). */
    publicBaseUrl: (env.UPLOADS_PUBLIC_URL || `${env.APP_BASE_URL || `http://localhost:${int(env.PORT, 4000)}`}/uploads`).replace(/\/+$/, ''),
  },

  /** Values the mobile app reads at start-up (GET /v1/app/config) and the help screen (M-14e). */
  app: {
    supportEmail: env.SUPPORT_EMAIL || 'support@txevents.com',
    supportResponseHours: int(env.SUPPORT_RESPONSE_HOURS, 24),
    minVersionIos: env.APP_MIN_VERSION_IOS || '1.0.0',
    minVersionAndroid: env.APP_MIN_VERSION_ANDROID || '1.0.0',
    paymentMethods: list(env.APP_PAYMENT_METHODS, ['card', 'wallet']),
  },

  payments: {
    provider: paymentProvider,
    // Mock deployments can boot without a configured gateway secret. Generate a private per-process key;
    // keep webhook verification enabled, and require a stable configured key for real providers.
    webhookSecret: env.PAYMENT_WEBHOOK_SECRET || (isProd && paymentProvider === 'mock' ? randomBytes(48).toString('hex') : 'dev-webhook-secret'),
    toleranceSeconds: int(env.PAYMENT_WEBHOOK_TOLERANCE_SECONDS, 300),
  },

  /** Mobile booking rules (M-09e pay later, M-10a resend, M-10c refund window). */
  commerce: {
    payLaterHoursBeforeEvent: int(env.PAY_LATER_HOURS_BEFORE_EVENT, 48),
    paymentReminderHoursBeforeDue: int(env.PAYMENT_REMINDER_HOURS_BEFORE_DUE, 24),
    refundWindowHoursBeforeEvent: int(env.REFUND_WINDOW_HOURS_BEFORE_EVENT, 48),
    ticketResendCooldownSeconds: int(env.TICKET_RESEND_COOLDOWN_SECONDS, 60),
    ticketResendMax: int(env.TICKET_RESEND_MAX, 5),
    /** The e-mailed ticket link is `<base>/<token>`; the app opens it and calls GET /v1/tickets/open/:token. */
    ticketLinkBase: env.TICKET_LINK_BASE || `${env.APP_BASE_URL || `http://localhost:${int(env.PORT, 4000)}`}/tickets/open`,
  },

  scan: {
    bundleSecret: env.SCAN_BUNDLE_SECRET || 'dev-scan-bundle-secret',
    bundleTtlMinutes: int(env.SCAN_BUNDLE_TTL_MINUTES, 120),
  },

  mail: {
    transport: env.MAIL_TRANSPORT || 'log',
    from: env.MAIL_FROM || 'TX EVENTS <no-reply@txevents.example>',
  },

  ai: {
    provider: env.AI_PROVIDER || 'none',
    baseUrl: env.AI_BASE_URL || '',
    apiKey: env.AI_API_KEY || '',
    model: env.AI_MODEL || '',
    timeoutMs: int(env.AI_TIMEOUT_MS, 30000),
    storeTranscripts: bool(env.AI_STORE_TRANSCRIPTS, false),
    diagnosticsRetentionDays: int(env.AI_DIAGNOSTICS_RETENTION_DAYS, 30),
  },

  scheduler: {
    enabled: bool(env.ENABLE_SCHEDULER, !isTest),
    intervalSeconds: int(env.SCHEDULER_INTERVAL_SECONDS, 30),
  },

  rateLimit: {
    windowSeconds: int(env.RATE_LIMIT_WINDOW_SECONDS, 60),
    max: int(env.RATE_LIMIT_MAX, 300),
    authMax: int(env.AUTH_RATE_LIMIT_MAX, 20),
  },

  seed: {
    platformAdminEmail: env.SEED_PLATFORM_ADMIN_EMAIL || 'platform.admin@txevents.example',
    platformAdminPassword: env.SEED_PLATFORM_ADMIN_PASSWORD || 'ChangeMe-12345',
  },
};

if (isProd) {
  const weak = ['dev-only', 'change-me'];
  const secrets = { JWT_ACCESS_SECRET: config.auth.accessSecret, PAYMENT_WEBHOOK_SECRET: config.payments.webhookSecret, SCAN_BUNDLE_SECRET: config.scan.bundleSecret };
  for (const [name, value] of Object.entries(secrets)) {
    if (!value || weak.some((w) => value.includes(w)) || value.length < 32) {
      throw new Error(`Refusing to start in production with a weak or default ${name}.`);
    }
  }
}

module.exports = config;

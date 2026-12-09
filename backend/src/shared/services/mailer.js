'use strict';

/**
 * Transactional e-mail abstraction, selected with MAIL_TRANSPORT:
 *   log  — prints the message to the console (development, tests).
 *   smtp — sends through the SMTP server in SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS.
 * To add another provider (SES API, SendGrid…): implement `send({ from, to, subject, text, html })` below.
 */
const nodemailer = require('nodemailer');
const config = require('../../config');
const logger = require('../logger');

let smtpClient = null;
function smtp() {
  if (smtpClient) return smtpClient;
  const s = config.mail.smtp;
  if (!s.host) throw new Error('MAIL_TRANSPORT=smtp needs SMTP_HOST');
  smtpClient = nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.secure, // true = TLS from the first byte (465)
    requireTLS: !s.secure, // 587: refuse to send if the server does not upgrade with STARTTLS
    auth: s.user ? { user: s.user, pass: s.pass } : undefined,
    pool: true, // reuse connections instead of logging in for every message
    connectionTimeout: s.timeoutMs,
    greetingTimeout: s.timeoutMs,
    socketTimeout: s.timeoutMs,
  });
  return smtpClient;
}

const transports = {
  log: {
    async send(message) {
      logger.info({ mail: { to: message.to, subject: message.subject, text: message.text } }, 'e-mail (log transport)');
      return { provider: 'log', id: null };
    },
  },
  smtp: {
    async send(message) {
      const info = await smtp().sendMail(message);
      logger.info({ mail: { to: message.to, subject: message.subject, id: info.messageId } }, 'e-mail sent (smtp)');
      return { provider: 'smtp', id: info.messageId };
    },
    /** Logs in without sending anything — used to check the settings. */
    verify: () => smtp().verify(),
  },
};

async function send(message) {
  const transport = transports[config.mail.transport];
  if (!transport) throw new Error(`Unknown MAIL_TRANSPORT "${config.mail.transport}"`);
  return transport.send({ from: config.mail.from, ...message });
}

module.exports = { send, transports };

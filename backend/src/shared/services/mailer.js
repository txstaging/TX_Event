'use strict';

/**
 * Transactional e-mail abstraction. The default `log` transport prints to the console (development).
 * To add a real provider (SES, SendGrid, SMTP…): implement `send({ to, subject, text, html })`
 * in a new transport below and select it with MAIL_TRANSPORT.
 */
const config = require('../../config');
const logger = require('../logger');

const transports = {
  log: {
    async send(message) {
      logger.info({ mail: { to: message.to, subject: message.subject, text: message.text } }, 'e-mail (log transport)');
      return { provider: 'log', id: null };
    },
  },
};

async function send(message) {
  const transport = transports[config.mail.transport];
  if (!transport) throw new Error(`Unknown MAIL_TRANSPORT "${config.mail.transport}"`);
  return transport.send({ from: config.mail.from, ...message });
}

module.exports = { send, transports };

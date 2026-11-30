'use strict';

/** Create an administrator without running the development demo seed. */
const { createInterface } = require('node:readline/promises');
const { Writable } = require('node:stream');
const { z } = require('zod');
const { sequelize, models } = require('../src/database');
const { assertPasswordPolicy, hashPassword } = require('../src/modules/auth/auth.service');

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  fullName: z.string().trim().min(1).max(160),
  password: z.string().max(200).refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must fit within 72 UTF-8 bytes'),
});

async function createPlatformAdmin(input) {
  const { email, fullName, password } = credentials.parse(input);
  assertPasswordPolicy(password);
  if (await models.User.findOne({ where: { email } })) {
    throw new Error('An account with this email already exists. Choose a new email; existing accounts are never changed.');
  }
  return models.User.create({
    email,
    fullName,
    passwordHash: await hashPassword(password),
    isPlatformAdmin: true,
    status: 'active',
    emailVerifiedAt: new Date(),
  });
}

async function promptCredentials() {
  if (!process.stdin.isTTY) {
    throw new Error('An interactive terminal is required. Run: docker compose exec backend npm run admin:create');
  }

  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!hidden) process.stdout.write(chunk, encoding);
      callback();
    },
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true });
  const cancel = new AbortController();
  terminal.on('SIGINT', () => cancel.abort());
  const ask = (label) => terminal.question(label, { signal: cancel.signal });

  try {
    const email = await ask('Administrator email: ');
    const fullName = (await ask('Full name [Platform Admin]: ')).trim() || 'Platform Admin';
    process.stdout.write('Password (10+ characters, upper/lowercase and a digit; hidden): ');
    hidden = true;
    const password = await ask('');
    process.stdout.write('\nConfirm password (hidden): ');
    const confirmation = await ask('');
    if (password !== confirmation) throw new Error('Passwords do not match.');
    return { email, fullName, password };
  } finally {
    hidden = false;
    process.stdout.write('\n');
    terminal.close();
  }
}

async function main() {
  try {
    const user = await createPlatformAdmin(await promptCredentials());
    console.log(`Platform administrator created: ${user.email}. Sign in at /login.`);
  } finally {
    await sequelize.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof z.ZodError ? error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('\n') : error.message);
    process.exitCode = 1;
  });
}

module.exports = { createPlatformAdmin };


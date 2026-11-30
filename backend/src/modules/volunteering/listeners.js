'use strict';

/**
 * Account deletion (M-14f): `user.deleted ({ userId })` cancels the person's live volunteer applications
 * (freeing an accepted spot) and erases the phone number and motivation they shared with organizers.
 */
const applications = require('./applications.service');

async function onUserDeleted(p) {
  const userId = p.userId || (p.user && p.user.id);
  if (userId) await applications.scrubForDeletedUser(userId);
}

function register(bus) {
  bus.on('user.deleted', onUserDeleted);
}

module.exports = { register, onUserDeleted };

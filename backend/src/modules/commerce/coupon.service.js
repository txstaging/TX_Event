'use strict';

/**
 * Discount codes (mobile M-09a/M-09c «EARLY10»). Event-scoped, case-insensitive (stored upper-case).
 * A redemption is counted when the order is created (under the coupon row lock) and given back when a
 * pending order is cancelled / expires / fails, so `maxRedemptions` can never be oversold.
 */
const { models } = require('../../database');
const C = require('../../shared/constants');
const { conflict, unprocessable, validation } = require('../../shared/errors');

const normalize = (code) => String(code || '').trim().toUpperCase();

/**
 * The coupon behind `code` if it can be used right now, else a 422.
 * Pass the order transaction to lock the row (the caller then calls `redeem`).
 */
async function findUsable(eventId, code, transaction = null, now = new Date()) {
  const coupon = await models.Coupon.findOne({
    where: { eventId, code: normalize(code) }, transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });
  if (!coupon || coupon.status !== C.COUPON_STATUS.ACTIVE || (coupon.startsAt && coupon.startsAt > now)) throw unprocessable('This discount code is not valid', 'COUPON_INVALID');
  if (coupon.endsAt && coupon.endsAt <= now) throw unprocessable('This discount code has expired', 'COUPON_EXPIRED');
  if (coupon.maxRedemptions !== null && coupon.redeemedCount >= coupon.maxRedemptions) throw unprocessable('This discount code has been fully used', 'COUPON_EXHAUSTED');
  return coupon;
}

/** Discount in minor units for a subtotal (never more than the subtotal). */
function discountFor(coupon, subtotalMinor) {
  if (!coupon) return 0;
  const raw = coupon.percentOff ? Math.round((subtotalMinor * coupon.percentOff) / 100) : coupon.amountOffMinor || 0;
  return Math.min(Math.max(raw, 0), subtotalMinor);
}

/** `discount` block of quotes and orders. */
const describe = (coupon, amountMinor) => (coupon ? { code: coupon.code, percentOff: coupon.percentOff, amountMinor } : null);

/** Count one redemption. The row must have been locked by `findUsable(…, transaction)`. */
const redeem = (coupon, transaction) => coupon.increment('redeemedCount', { by: 1, transaction });

/** Give a redemption back (order cancelled before payment). */
async function release(couponId, transaction) {
  const coupon = await models.Coupon.findByPk(couponId, { transaction, lock: transaction.LOCK.UPDATE });
  if (coupon) await coupon.update({ redeemedCount: Math.max(coupon.redeemedCount - 1, 0) }, { transaction });
}

// ── Admin CRUD hooks (shared/crud.js) ───────────────────────
function assertShape(c) {
  const errors = [];
  if (Boolean(c.percentOff) === Boolean(c.amountOffMinor)) errors.push({ field: 'percentOff', code: 'invalid', message: 'Set exactly one of percentOff or amountOffMinor' });
  if (c.startsAt && c.endsAt && new Date(c.startsAt) >= new Date(c.endsAt)) errors.push({ field: 'endsAt', code: 'invalid', message: 'endsAt must be after startsAt' });
  if (errors.length) throw validation(errors);
}

async function assertCodeFree(eventId, code, exceptId = null) {
  const existing = await models.Coupon.findOne({ where: { eventId, code: normalize(code) }, attributes: ['id'] });
  if (existing && existing.id !== exceptId) throw conflict(`The code "${normalize(code)}" already exists for this event`, 'COUPON_CODE_TAKEN');
}

const serialize = (c) => ({
  id: c.id, code: c.code, description: c.description, percentOff: c.percentOff, amountOffMinor: c.amountOffMinor,
  maxRedemptions: c.maxRedemptions, redeemedCount: c.redeemedCount, remaining: c.maxRedemptions === null ? null : Math.max(c.maxRedemptions - c.redeemedCount, 0),
  startsAt: c.startsAt, endsAt: c.endsAt, status: c.status, createdAt: c.createdAt, updatedAt: c.updatedAt,
});

const crudHooks = {
  serialize,
  async beforeCreate(req, data) {
    assertShape(data);
    await assertCodeFree(req.ctx.event.id, data.code);
    return { ...data, code: normalize(data.code) };
  },
  async beforeUpdate(req, row, data) {
    assertShape({ ...row.toJSON(), ...data });
    if (data.code) await assertCodeFree(req.ctx.event.id, data.code, row.id);
    return data;
  },
  /** A code that orders already used stays for the records — switch it off instead. */
  async beforeDelete(req, row) {
    if (await models.Order.count({ where: { couponId: row.id } })) throw conflict('This code was used by orders; disable it instead', 'COUPON_IN_USE');
  },
};

module.exports = { normalize, findUsable, discountFor, describe, redeem, release, serialize, crudHooks };

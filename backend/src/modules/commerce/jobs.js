'use strict';

const orders = require('./order.service');

module.exports = [
  // TK-008: pending orders hold quota for 15 minutes, then the reservation is released.
  { name: 'commerce.expire-pending-orders', run: () => orders.expirePendingOrders() },
  // Mobile M-09e / M-15f: pay-later orders get `order.payment_reminder` ~24 h before the deadline (event start − 48 h)
  // and are cancelled at the deadline (`order.auto_cancelled`, seats and coupon released).
  { name: 'commerce.cancel-unpaid-orders', run: () => orders.runUnpaidOrdersJob() },
];

// Demo data for the commerce feature (copy taken from the TK-01…TK-07 frames). Money = integer minor units.
export const passTypesMock = [
  { id: 'pt-visitor', name: 'Visitor', price: 0, sold: 812, quota: 1000, days: 'Day 1–3', zones: 'Exhibition hall', benefits: 'Expo access', status: 'On sale' },
  { id: 'pt-standard', name: 'Standard', price: 45000, sold: 612, quota: 800, days: 'Day 1–3', zones: 'Main stage, Startup', benefits: 'Talks', status: 'On sale' },
  { id: 'pt-engage', name: 'Engage', price: 90000, sold: 210, quota: 300, days: 'Day 1–3', zones: '+ Workshops', benefits: 'Workshop booking', status: 'On sale' },
  { id: 'pt-business', name: 'Business', price: 240000, sold: 140, quota: 200, days: 'Day 1–3', zones: '+ Lounge', benefits: 'Meetings eligible', status: 'On sale' },
  { id: 'pt-exhibitor', name: 'Exhibitor', price: 'Allocated', sold: 96, quota: 120, days: 'Day 1–3', zones: 'Booth staff', benefits: 'Expo access', status: 'On sale' },
  { id: 'pt-investor', name: 'Investor', price: 'By application', sold: 62, quota: 80, days: 'Day 1–3', zones: '+ Investor lounge', benefits: 'Meetings eligible', status: 'Hidden' },
];

export const matrixMock = {
  passes: ['Visitor', 'Standard', 'Engage', 'Business', 'Exhibitor', 'Investor'],
  // y = included, b = booking required, u = upgrade, n = prohibited
  rows: [
    { id: 'hall', label: 'Exhibition hall', cells: ['y', 'y', 'y', 'y', 'y', 'y'] },
    { id: 'stage', label: 'Main stage', cells: ['n', 'y', 'y', 'y', 'u', 'y'] },
    { id: 'workshops', label: 'Workshops (Lab 1–2)', cells: ['n', 'n', 'b', 'b', 'n', 'b'] },
    { id: 'lounge', label: 'Investor lounge', cells: ['n', 'n', 'n', 'u', 'n', 'y'] },
    { id: 'meetings', label: '1:1 meetings (NW-007)', cells: ['n', 'n', 'n', 'y', 'y', 'y'] },
  ],
};

// The Business pass opens with an unsaved quota (120) below the 140 already sold — the validation state drawn in TK-02.
export const passDetailMock = {
  'pt-business': {
    nameEn: 'Business', nameAr: 'الأعمال', price: '2400', quota: '120', description: 'Full access with meetings and the lounge.',
    venue: 'CICC + Investor Lounge', days: 'Day 1–3', zones: 'Main stage, Startup, Lounge', workshops: 'Booking required', benefits: 'Meetings eligible',
    upgrade: 'Upgrade message for Investor-only sessions',
    history: ['v3 · Sara M. · 2 d ago — added Lounge zone', 'v2 · Sara M. · 9 d ago — price set'],
  },
};

export const ordersMock = [
  { id: '10482', buyer: 'Hossam Ali', items: '1 × Standard', amount: 45000, payment: 'Refunded', tickets: 'Revoked', created: '8 Feb', paidAt: '8 Feb 2026 11:02' },
  { id: '10391', buyer: 'Ahmed Samir', items: '1 × Business', amount: 240000, payment: 'Paid', tickets: '1 active', created: '2 Feb', paidAt: '2 Feb 2026 14:21' },
  { id: '10510', buyer: 'Nile AI (3 seats)', items: '3 × Engage', amount: 270000, payment: 'Paid', tickets: '3 active', created: '3 Feb', paidAt: '3 Feb 2026 09:40' },
  { id: '10533', buyer: 'Salma Ibrahim', items: '1 × Business', amount: 240000, payment: 'Pending', tickets: 'Not issued', created: '1 Mar', paidAt: null },
  { id: '10534', buyer: 'Omar Fathy', items: '1 × Standard', amount: 45000, payment: 'Failed', tickets: 'Not issued', created: '1 Mar', paidAt: null },
  { id: '10477', buyer: 'Rana Youssef', items: '1 × Standard', amount: 45000, payment: 'Refund requested', tickets: '1 active', created: '4 Feb', paidAt: '4 Feb 2026 16:05' },
];
export const ORDERS_TOTAL = 1932;

export const refundsMock = [
  { id: 'RF-0091', orderId: '10477', buyer: 'Rana Youssef', amount: 45000, by: 'Lina A. · 2 h ago', step: 'Owner approval', status: 'Awaiting approval', reason: 'Duplicate purchase' },
  { id: 'RF-0090', orderId: '10466', buyer: 'Omar Fathy', amount: 90000, by: 'Lina A. · 1 d ago', step: 'Owner approval', status: 'Awaiting approval', reason: 'Attendee cannot travel' },
  { id: 'RF-0088', orderId: '10402', buyer: 'Ola Sherif', amount: 240000, by: 'Sara M. · 2 d ago', step: 'Owner approval', status: 'Awaiting approval', reason: 'Event conflict' },
  { id: 'RF-0085', orderId: '10482', buyer: 'Hossam Ali', amount: 45000, by: 'Lina A. · 4 d ago', step: 'Gateway', status: 'Gateway pending', reason: 'Wrong pass type' },
];

export const REFUND_REASONS = ['Duplicate purchase', 'Attendee cannot travel', 'Event conflict', 'Wrong pass type', 'Other'];

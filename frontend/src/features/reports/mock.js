// Demo data copied from the Figma frames RP-01 / RP-02 / RP-03.
export const reportTiles = [
  { key: 'registrations', title: 'Registrations', text: 'registration_started / completed by day and pass', icon: 'users', tint: 'navy', to: '/reports/registrations' },
  { key: 'purchases', title: 'Purchases', text: 'order_paid / refunded, revenue by pass', icon: 'ticket', tint: 'teal', to: '/reports/registrations' },
  { key: 'admissions', title: 'Admissions & scans', text: 'scan_accepted / denied by decision code and zone', icon: 'scan', tint: 'lime', to: '/reports/registrations' },
  { key: 'meetings', title: 'Meetings', text: 'requested, accepted, completed; match impressions (AIM-012)', icon: 'link', tint: 'purple', to: '/reports/registrations' },
  { key: 'news', title: 'News & content', text: 'news_view / click by item and feed', icon: 'file', tint: 'warning', to: '/reports/registrations' },
  { key: 'ai', title: 'AI usage', text: 'copilot_query / success / fallback', icon: 'spark', tint: 'purple', to: '/reports/registrations' },
];

export const recentExports = [
  { id: 'x1', name: 'Registrations · 12 Mar', by: 'Lina A.', rows: 2480, masked: 'Phone', status: 'Ready', expires: 'in 23 h' },
  { id: 'x2', name: 'Orders · March', by: 'Lina A.', rows: 1932, masked: 'Payment refs', status: 'Ready', expires: 'in 5 h' },
  { id: 'x3', name: 'Scans · Day 1', by: 'Sara M.', rows: 1368, masked: '—', status: 'Processing', expires: '—' },
];

/** 40 daily points (1 Feb – 12 Mar): ramp-up with a late spike, scaled to sum to `total`. */
function series(total, seed) {
  const raw = Array.from({ length: 40 }, (_, i) => 0.35 + (i / 39) * 0.9 + 0.22 * Math.sin(i * 0.9 + seed) + (i > 30 ? 0.25 : 0));
  const k = total / raw.reduce((a, b) => a + b, 0);
  return raw.map((v) => Math.round(v * k));
}
const labels = Array.from({ length: 40 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 1, 1 + i));
  return `${d.getUTCDate()} ${d.toLocaleString('en', { month: 'short', timeZone: 'UTC' })}`;
});

export const registrationsMock = {
  period: '1 Feb – 12 Mar 2026 · all passes · times in Africa/Cairo',
  kpis: [
    { key: 'started', label: 'Started', value: '3,120', hint: 'registration_started', icon: 'users', tint: 'navy' },
    { key: 'completed', label: 'Completed', value: '2,480', hint: 'registration_completed', icon: 'check', tint: 'lime' },
    { key: 'paid', label: 'Paid tickets', value: '1,932', hint: 'order_paid · de-duplicated', icon: 'ticket', tint: 'teal' },
    { key: 'refunded', label: 'Refunded', value: '14', hint: 'order_refunded · TK-010', icon: 'x', tint: 'warning' },
  ],
  labels,
  completed: series(2480, 1),
  started: series(3120, 2.4),
  definitions: [
    'Completed = form submitted and verified email',
    'Counted once per person per event (de-duplicated)',
    'Times stored UTC, shown in event time zone',
    'No private messages, match inputs or Copilot text',
  ],
  byPass: [
    { pass: 'Visitor', started: 1020, completed: 812, conversion: 80, paid: null },
    { pass: 'Standard', started: 820, completed: 612, conversion: 75, paid: 612 },
    { pass: 'Engage', started: 260, completed: 210, conversion: 81, paid: 210 },
    { pass: 'Business', started: 170, completed: 140, conversion: 82, paid: 140 },
  ],
  exportInfo: { maskedFields: 'Phone', rows: 2480 },
};

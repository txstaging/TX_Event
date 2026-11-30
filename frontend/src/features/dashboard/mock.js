// Demo data for DB-01 (taken from the Figma prototype). Replace by the real endpoint in api.js:
//   GET /v1/admin/events/:eventId/dashboard   (backend module: reports)
const days = Array.from({ length: 30 }, (_, i) => i);
const wave = (base, amp, seed) => days.map((i) => Math.round(base + i * 2.4 + Math.sin(i / 2 + seed) * amp));

export const dashboardMock = {
  greeting: { name: 'Sara', eventLine: 'Future Founders Summit 2026 · Day 1 of 3 · live · updated 14:32' },
  event: { name: 'Future Founders Summit 2026', status: 'Open', dates: '12–14 Mar 2026 · Cairo International Convention Center · GMT+2 · EN / AR', day: 'Day 1 of 3', sales: 'On sale', copilot: 'On', matchmaking: 'On' },
  kpis: [
    { key: 'registrations', label: 'Registrations', value: '2,480', delta: { text: '+12%', tone: 'up' }, hint: 'vs previous 7 days', icon: 'users1', tint: 'navy' },
    { key: 'purchases', label: 'Purchases', value: '1,932', delta: { text: '+8%', tone: 'up' }, hint: 'paid orders · EGP 1.24M', icon: 'cart', tint: 'teal' },
    { key: 'admissions', label: 'Admissions', value: '1,284', delta: { text: '61%', tone: 'flat' }, hint: 'of 2,105 active tickets', icon: 'door', tint: 'navy' },
    { key: 'scans', label: 'Scans', value: '1,368', delta: { text: '84 denied', tone: 'down' }, hint: 'all attempts · Day 1', icon: 'scan1', tint: 'purple' },
    { key: 'meetings', label: 'Meeting conversion', value: '63%', delta: { text: '198 / 312', tone: 'flat' }, hint: 'accepted ÷ requested', icon: 'link1', tint: 'navy' },
    { key: 'content', label: 'Content activity', value: '18.4k', delta: { text: '+3 today', tone: 'up' }, hint: 'news views', icon: 'eye', tint: 'teal' },
  ],
  sales: {
    labels: days.map((i) => { const d = new Date(2026, 1, 12 + i); return `${d.getDate()} ${d.toLocaleString('en', { month: 'short' })}`; }),
    registrations: wave(55, 7, 0),
    tickets: wave(80, 6, 1.5).map((v, i) => Math.round(v * 0.55 + 20 + i * 0.9)),
  },
  scans: {
    segments: [
      { name: 'Valid entry', value: 1284, color: '#15803d' },
      { name: 'Duplicate', value: 41, color: '#f5a524' },
      { name: 'Wrong zone / event', value: 32, color: '#5d1777' },
      { name: 'Revoked · quota', value: 11, color: '#00b3c9' },
    ],
    note: '2 devices offline · 37 scans queued · 3 conflicts',
  },
  sessions: [
    { time: '10:00', title: 'Opening keynote: AI in events', room: 'Hall A', used: 1180, cap: 1200, status: 'Live' },
    { time: '10:45', title: 'Scaling startup ops', room: 'Room 2', used: 96, cap: 120, status: 'Next' },
    { time: '11:30', title: 'Investor panel: Series A', room: 'Room 4', used: 100, cap: 100, status: 'Waitlist' },
    { time: '12:15', title: 'Hands-on: event analytics', room: 'Lab 1', used: 18, cap: 30, status: 'Scheduled' },
  ],
  quickActions: [
    { label: 'Add session', icon: 'clock1', to: '/agenda/sessions/new', tint: 'navy' },
    { label: 'Add speaker', icon: 'mic1', to: '/speakers/new', tint: 'teal' },
    { label: 'Create pass type', icon: 'ticket1', to: '/passes/new', tint: 'navy' },
    { label: 'Post news', icon: 'news1', to: '/news/new', tint: 'purple' },
    { label: 'Send notification', icon: 'bell', to: '/notifications/new', tint: 'navy' },
    { label: 'Export attendee list', icon: 'dl1', to: '/attendees', tint: 'teal' },
  ],
  meetings: {
    totals: [{ label: 'Requested', value: 312 }, { label: 'Accepted', value: 198 }, { label: 'Declined', value: 41 }, { label: 'Cancelled', value: 22 }],
    bars: [['5 Mar', 38], ['6 Mar', 52], ['7 Mar', 44], ['8 Mar', 78], ['9 Mar', 66], ['10 Mar', 92], ['11 Mar', 58], ['12 Mar', 80]].map(([label, value]) => ({ label, value })),
  },
  activity: [
    { who: 'Sara M.', initials: 'SM', text: 'published “Day 1 parking update”', ago: '2 min' },
    { who: 'System', initials: 'SY', text: 'processed refund for order #10482', ago: '8 min' },
    { who: 'Omar K.', initials: 'OK', text: 'moved “Investor panel” to Room 4', ago: '25 min' },
    { who: 'Check-in', initials: 'CI', text: 'device Gate B-02 went offline', ago: '31 min' },
    { who: 'Lina A.', initials: 'LA', text: 'added 3 speakers to Startup track', ago: '1 h' },
  ],
};

// Demo data for the agenda feature (copy from AG-01/02/03/05). One tiny in-memory store keeps the grid, list and editor consistent.
export const DAYS = [
  { value: 'thu', date: '12 Mar', label: 'Thu 12 Mar' },
  { value: 'fri', date: '13 Mar', label: 'Fri 13 Mar' },
  { value: 'sat', date: '14 Mar', label: 'Sat 14 Mar' },
];
export const GRID_START = 9 * 60;
export const GRID_END = 16 * 60;

const state = {
  version: 0,
  rooms: [
    { id: 'hall-a', name: 'Hall A', track: 'Main', zone: 'Ground · Z1', cap: '1,200' },
    { id: 'room-2', name: 'Room 2', track: 'Startup', zone: 'Level 1 · Z3', cap: '120' },
    { id: 'room-3', name: 'Room 3', track: 'Invest', zone: 'Level 1 · Z3', cap: '60' },
    { id: 'lab-1', name: 'Lab 1', track: 'Workshop', zone: 'Level 2 · Z5', cap: '30' },
    { id: 'foyer', name: 'Foyer', track: null, zone: 'Ground · Z1', cap: '—' },
  ],
  tracks: [
    { id: 'main', name: 'Main stage', sessions: 12 },
    { id: 'startup', name: 'Startup', sessions: 9 },
    { id: 'invest', name: 'Invest', sessions: 7 },
    { id: 'workshop', name: 'Workshop', sessions: 8 },
    { id: 'networking', name: 'Networking', sessions: 6 },
  ],
  types: [
    { id: 'keynote', name: 'Keynote', rule: 'First-come', tone: 'neutral' },
    { id: 'panel', name: 'Panel', rule: 'First-come', tone: 'neutral' },
    { id: 'workshop', name: 'Workshop', rule: 'Booking required', tone: 'warning' },
    { id: 'office', name: 'Office hours', rule: 'Booking required', tone: 'warning' },
    { id: 'networking', name: 'Networking', rule: 'Open', tone: 'success' },
    { id: 'talk', name: 'Talk', rule: 'First-come', tone: 'neutral' },
    { id: 'competition', name: 'Competition', rule: 'Open', tone: 'success' },
  ],
  sessions: [
    { id: 's1', title: 'Opening keynote: AI in events', titleAr: 'الكلمة الافتتاحية: الذكاء الاصطناعي في الفعاليات', day: 'thu', start: '10:00', end: '10:45', roomId: 'hall-a', track: 'Main stage', type: 'Keynote', speakers: 'M. Hassan', speakerList: [{ name: 'M. Hassan', role: 'Speaker · CEO, TX Events' }], capacity: 1200, booked: 1180, access: 'All passes', status: 'Published', note: '1,200 seats' },
    { id: 's2', title: 'Future of Gulf fintech', titleAr: 'مستقبل التقنية المالية في الخليج', day: 'thu', start: '11:00', end: '12:30', roomId: 'hall-a', track: 'Main stage', type: 'Panel', speakers: '3', speakerList: [], capacity: 1200, booked: 640, access: 'All passes', status: 'Published', note: '3 speakers' },
    { id: 's3', title: 'Scaling startup ops', titleAr: 'توسيع عمليات الشركات الناشئة', day: 'thu', start: '10:45', end: '11:30', roomId: 'room-2', track: 'Startup', type: 'Talk', speakers: 'L. Adel', speakerList: [{ name: 'L. Adel', role: 'Speaker · COO, Nilepay' }], capacity: 120, booked: 96, access: 'Standard +', status: 'Published', note: '120 seats' },
    { id: 's4', title: 'Pitch competition — heats', titleAr: 'مسابقة العروض — التصفيات', day: 'thu', start: '13:00', end: '14:00', roomId: 'room-2', track: 'Startup', type: 'Competition', speakers: 'Jury (5)', speakerList: [], capacity: null, booked: 0, access: 'Standard +', status: 'Draft', note: '' },
    { id: 's5', title: 'Investor panel: Series A', titleAr: 'جلسة المستثمرين: الجولة أ', day: 'thu', start: '11:30', end: '12:15', roomId: 'room-3', track: 'Invest', type: 'Panel', speakers: '4', speakerList: [], capacity: null, booked: 0, capLabel: 'Open', access: 'Investor only', status: 'Published', note: 'Investor-only' },
    { id: 's6', title: 'Founder office hours', titleAr: 'ساعات مكتبية للمؤسسين', day: 'thu', start: '11:45', end: '12:45', roomId: 'room-3', track: 'Invest', type: 'Office hours', speakers: '2', speakerList: [{ name: 'Nour Saleh', role: 'Mentor · Partner, Delta Ventures' }, { name: 'Karim Fawzy', role: 'Speaker · Founder, PayLink' }], capacity: 20, booked: 0, access: 'Business +', status: 'Draft', note: '' },
    { id: 's7', title: 'Hands-on: event analytics', titleAr: 'تطبيق عملي: تحليلات الفعاليات', day: 'thu', start: '12:15', end: '13:45', roomId: 'lab-1', track: 'Workshop', type: 'Workshop', speakers: 'R. Nabil', speakerList: [{ name: 'R. Nabil', role: 'Trainer · Analytics lead' }], capacity: 30, booked: 18, access: 'Booking req.', status: 'Published', note: 'Workshop · booking required' },
    { id: 's8', title: 'Networking lunch', titleAr: 'غداء التواصل', day: 'thu', start: '13:00', end: '14:00', roomId: 'foyer', track: 'Networking', type: 'Networking', speakers: '—', speakerList: [], capacity: null, booked: 0, access: 'All passes', status: 'Published', note: 'Open seating' },
    { id: 's9', title: 'Day 2 opening address', titleAr: 'كلمة افتتاح اليوم الثاني', day: 'fri', start: '09:30', end: '10:15', roomId: 'hall-a', track: 'Main stage', type: 'Keynote', speakers: 'S. Mahmoud', speakerList: [], capacity: 1200, booked: 410, access: 'All passes', status: 'Published', note: '1,200 seats' },
    { id: 's10', title: 'Seed funding clinic', titleAr: 'عيادة التمويل المبدئي', day: 'fri', start: '11:00', end: '12:00', roomId: 'room-3', track: 'Invest', type: 'Office hours', speakers: '2', speakerList: [], capacity: 20, booked: 7, access: 'Business +', status: 'Published', note: '' },
    { id: 's11', title: 'Closing ceremony', titleAr: 'حفل الختام', day: 'sat', start: '14:00', end: '15:00', roomId: 'hall-a', track: 'Main stage', type: 'Keynote', speakers: 'M. Hassan', speakerList: [], capacity: 1200, booked: 0, access: 'All passes', status: 'Draft', note: '1,200 seats' },
  ],
};

const listeners = new Set();
const bump = () => { state.version += 1; listeners.forEach((l) => l()); };

export const store = {
  subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
  version: () => state.version,
  get: () => state,
  saveSession(s) {
    const i = state.sessions.findIndex((x) => x.id === s.id);
    if (i >= 0) state.sessions = state.sessions.map((x, k) => (k === i ? { ...x, ...s } : x));
    else state.sessions = [...state.sessions, { speakerList: [], speakers: '—', booked: 0, note: '', ...s }];
    bump();
  },
  removeSession(id) { state.sessions = state.sessions.filter((s) => s.id !== id); bump(); },
  add(kind, item) { state[kind] = [...state[kind], item]; bump(); },
};

export const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

/** Sessions in the same room, same day, whose time range overlaps `s` (the session itself is ignored). */
export function findConflicts(s, sessions = state.sessions) {
  if (!s.roomId || !s.start || !s.end) return [];
  const a = toMin(s.start); const b = toMin(s.end);
  return sessions.filter((o) => o.id !== s.id && o.day === s.day && o.roomId === s.roomId && toMin(o.start) < b && a < toMin(o.end));
}

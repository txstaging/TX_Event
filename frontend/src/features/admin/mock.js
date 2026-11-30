// Demo data for US-01 / US-03 / AU-01 / ST-01 (taken from the Figma prototype).
// Real endpoints: /v1/admin/team, /v1/admin/roles, /v1/admin/audit-log, /v1/admin/settings (backend modules: iam, audit, orgs).

export const ROLES = ['Organizer owner', 'Event manager / editor', 'Registration / finance', 'Gate / room staff'];

const teamFirst = [
  { id: 'u-1', name: 'Sara Mahmoud', role: 'Organizer owner', extra: { label: 'Emergency Publishing (default)', tone: 'navy' }, other: '4', last: 'now' },
  { id: 'u-2', name: 'Omar Khaled', role: 'Event manager / editor', extra: { label: 'Create events (delegated)', tone: 'neutral' }, other: '2', last: '5 min' },
  { id: 'u-3', name: 'Nadia Rashed', role: 'Event manager / editor', extra: { label: 'Emergency Publishing', tone: 'neutral' }, other: '1', last: '1 h' },
  { id: 'u-4', name: 'Lina Adel', role: 'Registration / finance', extra: { label: 'Supervisor', tone: 'neutral' }, other: '—', last: '10 min' },
  { id: 'u-5', name: 'Gate staff 07', role: 'Gate / room staff', extra: { text: 'Zone: Main entrance' }, other: '0', last: '2 min' },
];
const names = ['Hana Fouad', 'Karim Nabil', 'Dina Samir', 'Youssef Amr', 'Mona Hatem', 'Tarek Salem', 'Rania Wael', 'Gate staff 08', 'Gate staff 09', 'Ahmed Lotfy', 'Salma Reda', 'Gate staff 10', 'Nour Essam'];
const teamRest = names.map((name, i) => ({
  id: `u-${i + 6}`, name, role: name.startsWith('Gate') ? 'Gate / room staff' : ROLES[1 + (i % 2)],
  extra: name.startsWith('Gate') ? { text: 'Zone: Hall B' } : { label: 'No extra permissions', tone: 'neutral', none: true },
  other: String(i % 3), last: `${(i + 1) * 12} min`,
}));

export const teamMock = { total: 18, items: [...teamFirst, ...teamRest] };

const cols = ['Platform admin', 'Owner', 'Event manager', 'Reg. / finance', 'Gate staff'];
export const rolesMock = {
  columns: cols,
  rows: [
    ['Events', 'Organizations · show, hide, edit, delete events', 'Full', 'Content · create if delegated', 'View', '—'],
    ['Tickets, orders & refunds', 'Billing', 'Full + approvals', 'Ticket actions · finance if granted', 'Finance for this event (granted)', '—'],
    ['News & Editorial', '—', 'Write & publish', 'Write & publish (own event)', '—', '—'],
    ['↳ Emergency Publishing', '—', 'Default · grants', 'If granted', '—', '—'],
    ['↳ Supervisor (extra permission)', '—', 'Grants · revokes', 'If granted', 'If granted', 'If granted'],
    ['AI Copilot', 'Sets & approves budget', 'Settings · requests budget', 'Sources & FAQ', '—', '—'],
    ['Check-in', '—', 'Full', 'View', 'View', 'Scanner app'],
    ['Reports', '—', 'All', 'Content · finance if granted', 'Finance', '— (403)'],
    ['Team & roles', 'Tenant admins', 'Manage team', '—', '—', '—'],
  ],
  supervisor: [
    { icon: 'ticket', title: 'Change ticket quotas', text: 'Sets how many tickets are left for each pass type, directly. Change is logged.' },
    { icon: 'warn', title: 'Follow order & payment issues', text: 'Sees failed and pending payments and follows them up. Does not approve refunds.' },
    { icon: 'scan', title: 'Override a denied scan', text: 'At the gate, lets a person in after a denial — a reason is required. Only Wrong zone, Quota reached and Duplicate (DEC-CK-01).' },
  ],
};

const auditFirst = [
  { id: 'a-1', time: '14:40', actor: 'Sara M.', actorFull: 'Sara Mahmoud · Organizer owner', action: 'Granted Emergency Publishing', object: 'Nadia R.', objectFull: 'Nadia Rashed · Emergency Publishing', change: 'None → Emergency Publishing', result: 'Success', when: '12 Mar 2026 14:40:12', cid: 'c_7f21…' },
  { id: 'a-2', time: '14:32', actor: 'Lina A.', actorFull: 'Lina Adel · Registration / finance', action: 'Refund approved', object: 'RF-0091 · #10477', objectFull: 'Refund RF-0091 · Order #10477', change: 'Pending → Approved', result: 'Success', when: '12 Mar 2026 14:32:40', cid: 'c_7e9b…' },
  { id: 'a-3', time: '14:20', actor: 'Gate staff 11', actorFull: 'Gate staff 11 · Gate / room staff', action: 'Override restricted scan', object: 'TKT-77B0…', objectFull: 'Ticket TKT-77B0… · Wrong zone', change: 'Denied → Admitted (reason given)', result: 'Success', when: '12 Mar 2026 14:20:05', cid: 'c_7d03…' },
  { id: 'a-4', time: '14:05', actor: 'Omar K.', actorFull: 'Omar Khaled · Event manager / editor', action: 'Sign-in failed 5 times', object: 'Account · Omar K.', objectFull: 'Account · Omar Khaled', change: 'Active → Temporarily blocked', result: 'Blocked', when: '12 Mar 2026 14:05:51', cid: 'c_7c44…' },
  { id: 'a-5', time: '13:58', actor: 'Gate staff 03', actorFull: 'Gate staff 03 · Gate / room staff', action: 'Opened finance report', object: 'Reports', objectFull: 'Reports · Finance', change: 'No change', result: 'Denied (403)', when: '12 Mar 2026 13:58:19', cid: 'c_7b10…' },
];
const sample = [['Sara M.', 'Changed ticket quota', 'Pass · Standard', 'Success'], ['Mai K.', 'Published news item', 'News · Day 1 parking update', 'Success'], ['Omar K.', 'Exported attendee list', 'Attendees', 'Success'], ['Lina A.', 'Opened payment settings', 'Commerce', 'Denied (403)'], ['Gate staff 07', 'Override denied scan', 'TKT-91C2…', 'Success']];
const auditRest = Array.from({ length: 40 }, (_, i) => {
  const [actor, action, object, result] = sample[i % sample.length];
  const m = 55 - i;
  return { id: `a-${i + 6}`, time: `13:${String(Math.max(m, 0)).padStart(2, '0')}`, actor, actorFull: actor, action, object, objectFull: object, change: 'See details', result, when: `12 Mar 2026 13:${String(Math.max(m, 0)).padStart(2, '0')}:00`, cid: `c_${(7000 + i).toString(16)}…` };
});
export const auditMock = { total: 2318, items: [...auditFirst, ...auditRest] };
export const RESULT_TONE = { Success: 'success', Blocked: 'warning', 'Denied (403)': 'error' };

export const settingsMock = {
  nameEn: 'Transformix Events', nameAr: 'ترانسفورمكس للفعاليات', email: 'support@txevents.example', country: 'Egypt',
  languages: 'English, Arabic', timezone: 'Africa/Cairo (GMT+2)', currency: 'EGP', legal: 'Terms & privacy (EN/AR) links', retention: '12 months after the event',
  options: {
    country: ['Egypt', 'Saudi Arabia', 'United Arab Emirates', 'Jordan'],
    languages: ['English, Arabic', 'Arabic, English', 'English only', 'Arabic only'],
    timezone: ['Africa/Cairo (GMT+2)', 'Asia/Riyadh (GMT+3)', 'Asia/Dubai (GMT+4)'],
    currency: ['EGP', 'SAR', 'AED', 'USD'],
    legal: ['Terms & privacy (EN/AR) links', 'Terms & privacy (EN) link', 'Custom per event'],
    retention: ['6 months after the event', '12 months after the event', '24 months after the event'],
  },
};

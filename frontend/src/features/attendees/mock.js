// Demo data copied from the Figma frames AT-01, AT-02, RG-01, RG-02.
export const ATTENDEE_TOTAL = 2480;

const seed = [
  { id: 'att-1', name: 'Ahmed Samir', email: 'ahmed.samir@mail.example', pass: 'Business', ticket: 'Active', checkedIn: 'Yes · 09:12', consents: ['Mkt', 'Net', 'AI'], registered: '2 Feb' },
  { id: 'att-2', name: 'Rana Youssef', email: 'rana.y@mail.example', pass: 'Standard', ticket: 'Active', checkedIn: 'No', consents: ['Net'], registered: '4 Feb' },
  { id: 'att-3', name: 'Tarek Mansour', email: 'tarek@startup.example', pass: 'Investor', ticket: 'Checked in', checkedIn: 'Yes · 10:03', consents: ['Net', 'AI', 'Leads'], registered: '5 Feb' },
  { id: 'att-4', name: 'Salma Ibrahim', email: 'salma.i@mail.example', pass: 'Visitor', ticket: 'Pending', checkedIn: '–', consents: [], registered: '1 Mar' },
  { id: 'att-5', name: 'Hossam Ali', email: 'h.ali@mail.example', pass: 'Standard', ticket: 'Refunded', checkedIn: '–', consents: ['Mkt'], registered: '8 Feb' },
];

const first = ['Omar', 'Layla', 'Youssef', 'Mona', 'Karim', 'Nour', 'Khaled', 'Dina', 'Sami', 'Huda', 'Adel', 'Reem'];
const last = ['Farouk', 'Haddad', 'Nasser', 'Saleh', 'Darwish', 'Khoury', 'Aziz', 'Mahdi', 'Fahmy', 'Rizk'];
const passes = ['Business', 'Standard', 'Investor', 'Visitor', 'Exhibitor', 'Engage'];
const tickets = ['Active', 'Active', 'Checked in', 'Pending', 'Refunded'];
const consentSets = [['Mkt', 'Net'], ['Net'], [], ['Net', 'AI'], ['Mkt', 'Net', 'AI'], ['Net', 'AI', 'Leads']];
const months = ['Feb', 'Mar'];

const rows = Array.from({ length: ATTENDEE_TOTAL }, (_, i) => {
  if (i < seed.length) return seed[i];
  const f = first[i % first.length];
  const l = last[(i * 7) % last.length];
  const ticket = tickets[i % tickets.length];
  return {
    id: `att-${i + 1}`,
    name: `${f} ${l}`,
    email: `${f}.${l}${i}@mail.example`.toLowerCase(),
    pass: passes[(i * 3) % passes.length],
    ticket,
    checkedIn: ticket === 'Checked in' ? `Yes · 1${i % 10}:${String(10 + (i % 49)).padStart(2, '0')}` : ticket === 'Active' ? 'No' : '–',
    consents: consentSets[i % consentSets.length],
    registered: `${1 + (i % 27)} ${months[i % 2]}`,
  };
});

export const attendeesMock = ({ q = '', pass = 'All', ticket = 'All', consent = 'Any', page = 1, pageSize = 5 } = {}) => {
  const term = q.trim().toLowerCase();
  const list = rows.filter((r) => (
    (!term || r.name.toLowerCase().includes(term) || r.email.includes(term) || r.id.includes(term))
    && (pass === 'All' || r.pass === pass)
    && (ticket === 'All' || r.ticket === ticket)
    && (consent === 'Any' || r.consents.includes(consent))
  ));
  return { total: list.length, rows: list.slice((page - 1) * pageSize, page * pageSize) };
};

const consentRows = (r) => [
  { id: 'c-mkt', purpose: 'Marketing', granted: r.consents.includes('Mkt'), since: '2 Feb 2026', source: 'Registration form' },
  { id: 'c-net', purpose: 'Networking', granted: r.consents.includes('Net'), since: '2 Feb 2026', source: 'Registration form' },
  { id: 'c-ai', purpose: 'AI matchmaking', granted: r.consents.includes('AI'), since: '10 Feb 2026', source: 'Mobile app' },
  { id: 'c-leads', purpose: 'Exhibitor lead sharing', granted: r.consents.includes('Leads'), since: '–', source: '–' },
].map((c) => (c.granted ? c : { ...c, since: '–', source: '–' }));

export const attendeeDetailMock = (id) => {
  const r = rows.find((x) => x.id === id) || rows[0];
  const base = r.id === 'att-1'
    ? { company: 'Nile AI', role: 'Head of partnerships', interests: 'Fintech, AI, Logistics', language: 'Arabic', communication: 'Email · push (opted in)' }
    : { company: 'Independent', role: 'Attendee', interests: 'Startups, Networking', language: 'English', communication: 'Email' };
  const checked = r.ticket === 'Checked in' || r.id === 'att-1';
  return {
    ...r,
    ...base,
    ticket: r.id === 'att-1' ? 'Checked in' : r.ticket,
    summary: `${r.pass} pass · ticket ${r.ticket.toLowerCase()}${checked ? ' · checked in 12 Mar 09:12' : ''} · registered ${r.registered}`,
    consentStates: consentRows(r),
    tickets: [{ id: 'TKT-8F3A…', pass: r.pass, status: r.id === 'att-1' ? 'Checked in' : r.ticket, order: '#10391' }],
    changes: [
      'Lina A. corrected Company (‘Nile Ai’ → ‘Nile AI’) · reason: attendee request · 3 Mar',
      'Ahmed S. granted AI matchmaking consent · 10 Feb',
      'Ticket issued after verified payment · 2 Feb',
    ],
  };
};

export const formsMock = [
  { id: 'form-main', name: 'Main registration', passes: 'Visitor, Standard, Engage, Business', fields: 12, consents: 4, submissions: '2,310', status: 'Published', edited: 'Sara M. · 2 d' },
  { id: 'form-investor', name: 'Investor application', passes: 'Investor', fields: 16, consents: 4, submissions: '142', status: 'Published', edited: 'Sara M. · 5 d' },
  { id: 'form-exhibitor', name: 'Exhibitor staff', passes: 'Exhibitor', fields: 8, consents: 2, submissions: '28', status: 'Draft', edited: 'Omar K. · 1 h' },
];

export const formDetailMock = (id) => {
  if (id === 'form-new') return { id, name: 'Untitled form', status: 'Draft', version: 0, fields: [], consents: [] };
  const f = formsMock.find((x) => x.id === id) || formsMock[0];
  return {
    id: f.id, name: f.name, status: f.status, version: 4,
    fields: [
      { id: 'f1', label: 'Full name', type: 'Short text', required: true, labelAr: 'الاسم الكامل', rule: 'EN/AR label', options: '' },
      { id: 'f2', label: 'Email', type: 'Email', required: true, labelAr: 'البريد الإلكتروني', rule: 'verified by OTP (RG-001)', options: '' },
      { id: 'f3', label: 'Company', type: 'Short text', required: false, labelAr: 'الشركة', rule: '', options: '' },
      { id: 'f4', label: 'Role / job title', type: 'Single choice', required: true, labelAr: 'المسمى الوظيفي', rule: '', options: 'Founder, Investor, Corporate, Student, Other' },
      { id: 'f5', label: 'Interests', type: 'Interests (tags)', required: false, labelAr: 'الاهتمامات', rule: 'Used for agenda & matching', options: '' },
    ],
    consents: [
      { id: 'k1', name: 'Marketing communications', purpose: 'Event updates and offers', note: 'Optional' },
      { id: 'k2', name: 'Networking visibility', purpose: 'Visible to other attendees', note: 'Optional' },
      { id: 'k3', name: 'AI matchmaking', purpose: 'Meeting suggestions', note: 'Separate from networking (AIM-001)' },
      { id: 'k4', name: 'Exhibitor lead sharing', purpose: '', note: 'Add purpose text' },
    ],
  };
};

// Demo data copied from the Figma frames SP-01, SP-02, EX-01, EX-02, IM-01.
const FIRST = ['Amr', 'Dalia', 'Yara', 'Tarek', 'Salma', 'Hady', 'Nada', 'Ziad', 'Rana', 'Sherif', 'Heba', 'Ali'];
const LAST = ['Mostafa', 'Ibrahim', 'Khalil', 'Samir', 'Farouk', 'Gamal', 'Nasser', 'Zaki', 'Hamdy', 'Sabry', 'Ashraf', 'Wahba'];
const TITLES = ['CEO · Orbit Labs', 'Partner · Cedar Capital', 'Head of Product · Fawry', 'Founder · Kiosk', 'VP Growth · Vezeeta', 'Investor · Flat6Labs'];
const ago = ['2 h', '4 h', '1 d', '2 d', '3 d', '5 d'];
const who = ['Omar K.', 'Sara M.'];

const SESSIONS = {
  'spk-1': [{ title: 'Founder office hours', status: 'Draft' }, { title: 'Investor panel: Series A', status: 'Published' }],
  'spk-2': [{ title: 'Scaling payments in MENA', status: 'Published' }],
  'spk-3': [{ title: 'Applied AI keynote', status: 'Published' }, { title: 'Data for founders', status: 'Draft' }, { title: 'Ask me anything', status: 'Draft' }],
  'spk-4': [{ title: 'Marketplace data lessons', status: 'Draft' }],
};

const realSpeakers = [
  ['Nour Saleh', 'Mentor', 'Partner · Delta Ventures', 'EN · AR', 'Published', 'Omar K. · 1 h'],
  ['Karim Fawzy', 'Speaker', 'Founder · PayLink', 'EN · AR', 'Published', 'Omar K. · 1 d'],
  ['Mona Hassan', 'Speaker', 'CTO · Nile AI', 'EN only', 'Published', 'Sara M. · 2 d'],
  ['Rami Nabil', 'Speaker', 'Data lead · Souq', 'EN · AR', 'Draft', 'Omar K. · 3 h'],
  ['Layla Adel', 'Mentor', 'Investor · Gulf Angels', 'AR only', 'Draft', 'Omar K. · 5 h'],
];

export const speakersMock = Array.from({ length: 38 }, (_, i) => {
  if (i < 5) {
    const [name, role, titleCompany, content, status, edited] = realSpeakers[i];
    return { id: `spk-${i + 1}`, name, role, titleCompany, sessions: SESSIONS[`spk-${i + 1}`] || [], content, status, edited };
  }
  return {
    id: `spk-${i + 1}`, name: `${FIRST[i % 12]} ${LAST[(i * 5) % 12]}`, role: i % 4 === 0 ? 'Mentor' : 'Speaker', titleCompany: TITLES[i % 6], sessions: [],
    content: i % 7 === 0 ? 'EN only' : 'EN · AR', status: i % 3 === 0 ? 'Draft' : 'Published', edited: `${who[i % 2]} · ${ago[i % 6]}`,
  };
});

export const speakerProfile = {
  id: 'spk-1', nameEn: 'Nour Saleh', nameAr: 'نور صالح', role: 'Mentor', jobTitle: 'Partner', company: 'Delta Ventures',
  website: 'http://delta-vc.example/redirect?u=…', bioEn: 'Invests in seed-stage fintech across MENA…', bioAr: '',
  status: 'Published', version: 6, authoredBy: 'Omar Khaled · 4 Nov', lastEdited: 'Omar Khaled · 1 h ago', before: 'Sara Mahmoud · 2 d ago',
  photo: 'nour-saleh.jpg · 1.2 MB', sessions: SESSIONS['spk-1'].map((x, i) => ({ ...x, id: i, when: i ? '12 Mar · 11:30' : '12 Mar · 11:45', room: 'Room 3' })),
};

const COMPANIES = ['Orbit Labs', 'Cedar Capital', 'Kiosk', 'Vezeeta', 'Fawry', 'Flat6Labs', 'Swvl', 'Rabbit', 'Brimore', 'Instabug', 'Halan', 'Valu', 'Sylndr', 'Mylo', 'Paymob', 'Dsquares', 'Thndr', 'Telda', 'Bokra'];
const realPartners = [
  ['PayLink', 'Sponsor', 'Gold', 'B-12', 3, 'EN · AR', 'Published'],
  ['Nile AI', 'Exhibitor', 'AI & Data', 'A-04', 2, 'EN · AR', 'Published'],
  ['Delta Ventures', 'Investor partner', '—', '—', 1, 'EN only', 'Published'],
  ['GreenGrid', 'Exhibitor', 'Climate tech', 'C-07', 0, 'EN · AR', 'Draft'],
  ['Souq Logistics', 'Exhibitor', 'Logistics', 'Booth TBD', 1, 'AR only', 'Draft'],
];
export const partnersMock = Array.from({ length: 24 }, (_, i) => {
  if (i < 5) {
    const [name, type, category, booth, contacts, content, status] = realPartners[i];
    return { id: `ptn-${i + 1}`, name, type, category, booth, contacts, content, status };
  }
  return {
    id: `ptn-${i + 1}`, name: COMPANIES[i - 5], type: i % 3 === 0 ? 'Sponsor' : 'Exhibitor', category: i % 3 === 0 ? 'Silver' : ['Fintech', 'Health', 'Retail'][i % 3],
    booth: `${'ABCD'[i % 4]}-${String(10 + i).padStart(2, '0')}`, contacts: i % 4, content: i % 6 === 0 ? 'EN only' : 'EN · AR', status: i % 4 === 0 ? 'Draft' : 'Published',
  };
});

export const partnerProfile = {
  id: 'ptn-1', nameEn: 'PayLink', nameAr: 'باي لينك', type: 'Sponsor', tier: 'Gold', booth: 'B-12', website: 'https://paylink.example',
  email: 'partners@paylink.example', descEn: 'Payments infrastructure for fast-growing teams.', descAr: 'بنية تحتية للمدفوعات للفرق سريعة النمو.',
  status: 'Published', version: 3,
  contacts: [
    { id: 'c1', name: 'Hana Ali', email: 'hana@paylink.example', access: 'Editor' },
    { id: 'c2', name: 'Youssef Omar', email: 'youssef@paylink.example', access: 'Leads viewer' },
    { id: 'c3', name: 'Dina Fares', email: 'dina@paylink.example', access: 'Leads viewer' },
  ],
};

export const importMock = {
  file: { name: 'speakers-gts-2026.csv', rows: 52, uploaded: '14:40' },
  summary: { valid: 46, duplicates: 2, missing: 2, unsafe: 1 },
  skipped: [
    { row: 7, name: 'Karim Fawzy', problem: 'Duplicate', tone: 'warning', detail: 'Matches existing speaker (same email)' },
    { row: 12, name: 'Mona Hassan', problem: 'Duplicate', tone: 'warning', detail: 'Appears twice in file (rows 12, 31)' },
    { row: 19, name: '—', problem: 'Missing mandatory', tone: 'error', detail: 'Full name (English) empty' },
    { row: 24, name: 'GreenGrid', problem: 'Missing mandatory', tone: 'error', detail: 'Type empty' },
    { row: 40, name: 'Souq Logistics', problem: 'Unsafe link', tone: 'error', detail: 'Website uses http:// redirect' },
  ],
};

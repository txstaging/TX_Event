// Demo data for NH-01 / NH-02 / NH-05 (taken from the Figma prototype).
// Real endpoints: GET /v1/admin/events/:eventId/news (backend module: news).
export const NEWS_STATUS_TONE = { 'In review': 'info', Approved: 'purple', Draft: 'warning', Scheduled: 'success', Published: 'navy', Corrected: 'warning', Retracted: 'neutral' };

const first = [
  { id: 'n-1', title: 'Gate B closed — use Gate A', type: 'Event alert', urgent: true, lang: 'EN · AR', author: 'Omar K.', ai: false, source: 'Official', status: 'Draft', version: 2 },
  { id: 'n-2', title: 'Investor panel moved to Room 4', type: 'Agenda update', lang: 'EN · AR', author: 'Omar K.', ai: false, source: 'Session record', status: 'Draft', version: 1 },
  { id: 'n-3', title: 'Speaker spotlight: Nour Saleh', type: 'Event news', lang: 'EN', author: 'Mai K.', ai: true, source: 'Speaker record', status: 'Draft', version: 1 },
  { id: 'n-4', title: 'Day 1 parking update', type: 'Announcement', lang: 'EN · AR', author: 'Sara M.', ai: false, source: 'Official', status: 'Published', version: 3 },
  { id: 'n-5', title: 'Meet PayLink at booth B-12', type: 'Sponsored', lang: 'EN · AR', author: 'Mai K.', ai: false, source: 'Sponsor', status: 'Scheduled', version: 1 },
];
const filler = [
  ['Registration desk opens at 07:30', 'Announcement', 'Official', 'Published'],
  ['Workshop hall B: seats left', 'Agenda update', 'Session record', 'Published'],
  ['Networking dinner venue confirmed', 'Event news', 'Official', 'Published'],
  ['Keynote livestream link', 'Announcement', 'Official', 'Published'],
  ['Startup pitch finalists announced', 'Event news', 'Session record', 'Published'],
  ['Shuttle schedule from Maadi', 'Announcement', 'Official', 'Published'],
  ['Wi-Fi network names', 'Announcement', 'Official', 'Published'],
  ['Meet the mentors: office hours', 'Event news', 'Speaker record', 'Published'],
  ['Sponsor lounge opening hours', 'Sponsored', 'Sponsor', 'Published'],
  ['Fintech track recap', 'Event news', 'Session record', 'Published'],
  ['Badge pick-up reminder', 'Announcement', 'Official', 'Published'],
  ['Lost and found at Gate A', 'Announcement', 'Official', 'Published'],
  ['Room 2 AV check complete', 'Agenda update', 'Session record', 'Scheduled'],
  ['Panel: Funding in MENA', 'Agenda update', 'Session record', 'Draft'],
  ['Exhibitor map updated', 'Event news', 'Exhibitor record', 'Corrected'],
  ['Cancelled: Sponsor breakfast', 'Event alert', 'Official', 'Retracted'],
];
const rest = Array.from({ length: 26 }, (_, i) => {
  const [title, type, source, status] = filler[i % filler.length];
  return {
    id: `n-${i + 6}`, title: i < filler.length ? title : `${title} (${Math.floor(i / filler.length) + 1})`, type,
    lang: i % 3 ? 'EN · AR' : 'EN', author: ['Sara M.', 'Omar K.', 'Mai K.'][i % 3], ai: false, source, status, version: 1 + (i % 3),
  };
});

export const newsMock = {
  items: [...first, ...rest],
  feedCounts: { ops: 9, event: 17 },
  chips: [
    { key: 'c1', status: 'Draft', count: 6 },
    { key: 'c2', status: 'Draft', count: 3 },
    { key: 'c3', status: 'Scheduled', count: 2 },
    { key: 'c4', status: 'Scheduled', count: 1 },
    { key: 'c5', status: 'Published', count: 12 },
    { key: 'c6', status: 'Corrected', count: 1 },
    { key: 'c7', status: 'Retracted', count: 1 },
  ],
  types: ['Event alert', 'Agenda update', 'Announcement', 'Sponsored', 'Event news'],
  categories: ['Speakers', 'Logistics', 'Agenda', 'Sponsors', 'General'],
  linkedRecords: ['Session · Opening keynote', 'Speaker · Nour Saleh', 'Speaker · Mai Khaled', 'Exhibitor · PayLink', 'Exhibitor · Delta Ventures'],
  retractReasons: ['Published by mistake', 'Information is no longer accurate', 'Legal or sponsor request', 'Duplicate of another item'],
};

export const newsDetail = {
  draft: {
    id: 'n-3', status: 'Draft', version: 1, author: 'Mai K.', age: '20 min ago',
    type: 'Event news', category: 'Speakers', headlineEn: 'Speaker spotlight: Nour Saleh on seed-stage fintech',
    headlineAr: 'تعرّف على المتحدثة: نور صالح', excerptEn: 'Meet the Delta Ventures partner before her office hours on 12 Mar.',
    excerptAr: 'قابلها قبل الساعات المكتبية يوم ١٢ مارس.', event: 'Future Founders Summit 2026', linked: '', aiUsed: true,
  },
  published: {
    id: 'n-4', title: 'Day 1 parking update', subtitle: 'Announcement · Published v3 · Operational updates · all attendees', status: 'Published',
    versions: [
      { v: 'v3', status: 'Published', editedBy: 'Sara M.', publishedBy: 'Omar K.', at: '12 Mar 08:05', ai: '—' },
      { v: 'v2', status: 'Corrected', editedBy: 'Sara M.', publishedBy: 'Omar K.', at: '11 Mar 19:40', ai: '—' },
      { v: 'v1', status: 'Published', editedBy: 'Sara M.', publishedBy: 'Omar K.', at: '11 Mar 18:10', ai: 'Translation' },
    ],
    record: [['Author', 'Sara Mahmoud'], ['First published', '11 Mar 18:10'], ['Last published', '12 Mar 08:05'], ['Published by', 'Omar Khaled'], ['Feed', 'Operational updates']],
    contentEn: 'Parking P2 is full. Use P4 with shuttle every 10 min.', contentAr: 'موقف P2 ممتلئ. استخدم P4 مع حافلة كل ١٠ دقائق.',
  },
  suggestions: {
    excerptEn: 'Nour Saleh leads seed-stage fintech investments at Delta Ventures. Meet her at office hours on 12 Mar.',
    headlineAr: 'تعرّف على المتحدثة: نور صالح', excerptAr: 'قابلها قبل الساعات المكتبية يوم ١٢ مارس.',
  },
};

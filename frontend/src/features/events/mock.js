import { formatRange, initialsOf, slugify } from './utils';

const loc = (extra = {}) => ({
  contentLanguages: 'English, Arabic', fallback: 'ar-en', currency: 'EGP — Egyptian pound', dateFormat: '12 Mar 2026 · 24-hour',
  termsEn: 'https://…/terms-en', termsAr: 'https://…/terms-ar', privacyEn: 'https://…/privacy-en', privacyAr: 'https://…/privacy-ar',
  ...extra,
});

const base = [
  { id: 'evt-ffs-2026', name: 'Future Founders Summit 2026', nameAr: 'قمة رواد المستقبل ٢٠٢٦', kind: 'Conference · 3 days', typeLabel: 'Conference · Summit', type: 'Conference',
    startDate: '2026-03-12', endDate: '2026-03-14', venueName: 'CICC', city: 'Cairo', timezone: 'Africa/Cairo (GMT+2)', languages: 'EN · AR', status: 'Open', registered: 2480, capacity: 3000,
    hours: '09:00 – 18:00', ...loc({ privacyAr: 'http://…/privacy-ar' }) },
  { id: 'evt-asd-2026', name: 'Alexandria Startup Day', nameAr: 'يوم الإسكندرية للشركات الناشئة', kind: 'Startup event', type: 'Networking', startDate: '2026-04-18', endDate: '2026-04-18',
    venueName: 'Bibliotheca', city: 'Alexandria', timezone: 'Africa/Cairo (GMT+2)', languages: 'AR · EN', status: 'Published', registered: 312, capacity: 800, hours: '10:00 – 17:00', ...loc({ fallback: 'en-ar' }) },
  { id: 'evt-icr-2026', name: 'Investor Connect Riyadh', nameAr: 'منصة المستثمرين الرياض', kind: 'Investor meetings', type: 'Investor meetings', startDate: '2026-05-06', endDate: '2026-05-07',
    venueName: 'KAFD', city: 'Riyadh', timezone: 'Asia/Riyadh (GMT+3)', languages: 'EN · AR', status: 'Draft', registered: null, capacity: null, hours: '09:00 – 17:00', ...loc({ currency: 'SAR — Saudi riyal' }) },
  { id: 'evt-dfw-2026', name: 'Dubai FinTech Workshop', nameAr: 'ورشة دبي للتقنية المالية', kind: 'Workshop', type: 'Workshop', startDate: '2026-06-22', endDate: '2026-06-22',
    venueName: 'DIFC', city: 'Dubai', timezone: 'Asia/Dubai (GMT+4)', languages: 'EN', status: 'Draft', registered: null, capacity: null, hours: '09:00 – 13:00', ...loc({ contentLanguages: 'English only', currency: 'AED — UAE dirham' }) },
  { id: 'evt-ffs-2025', name: 'Future Founders Summit 2025', nameAr: 'قمة رواد المستقبل ٢٠٢٥', kind: 'Conference · 3 days', type: 'Conference', startDate: '2025-03-10', endDate: '2025-03-12',
    venueName: 'CICC', city: 'Cairo', timezone: 'Africa/Cairo (GMT+2)', languages: 'EN · AR', status: 'Closed', registered: 4105, capacity: 4200, hours: '09:00 – 18:00', ...loc() },
  { id: 'evt-cfm-2024', name: 'Cairo Founders Meetup 2024', nameAr: 'لقاء مؤسسي القاهرة ٢٠٢٤', kind: 'Networking', type: 'Networking', startDate: '2024-10-03', endDate: '2024-10-03',
    venueName: 'GrEEK Campus', city: 'Cairo', timezone: 'Africa/Cairo (GMT+2)', languages: 'AR', status: 'Archived', registered: 860, capacity: 900, hours: '18:00 – 21:00', ...loc({ contentLanguages: 'Arabic only' }) },
];

export const eventsSeed = base.map((e) => ({
  org: 'Transformix Events', defaultLanguage: 'English', shortEn: '', shortAr: '', slug: slugify(e.name), floors: 3, zones: 8, tracks: '', ...e,
  initials: initialsOf(e.name), venue: `${e.venueName} · ${e.city}`, dates: formatRange(e.startDate, e.endDate),
}));

/** Extra data shown on the details screen (EV-02). */
export const detailsExtra = {
  published: 'Published v14 by Sara M., 2 h ago',
  venues: [
    { name: 'Cairo Int’l Convention Center', meta: 'Cairo · 3 floors · 8 zones · 14 rooms', status: 'Published' },
    { name: 'Startup Village tent', meta: 'Cairo · 1 floor · 2 zones · 3 rooms', status: 'Published' },
    { name: 'Investor Lounge', meta: 'Cairo · 1 floor · 1 zone · 6 rooms', status: 'Draft' },
  ],
  versions: [
    { v: 'v14', by: 'Sara M. · 2 h ago', status: 'Published' },
    { v: 'v13', by: 'Omar K. · 5 h ago', note: 'Draft edit' },
    { v: 'v12', by: 'Sara M. · 1 d ago', status: 'Published' },
  ],
  team: [
    { initials: 'SM', name: 'Sara Mahmoud', role: 'Organizer owner' },
    { initials: 'OK', name: 'Omar Khaled', role: 'Event manager' },
    { initials: 'LA', name: 'Lina Adel', role: 'Registration / finance' },
    { initials: '+12', name: 'Gate / room staff', role: 'Scanner app' },
  ],
};

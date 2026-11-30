export const STATUSES = ['Draft', 'Published', 'Open', 'Closed', 'Archived'];
// Select options are { value (what the backend stores), label (what the user reads) }.
export const EVENT_TYPES = [
  { value: 'conference', label: 'Conference' }, { value: 'summit', label: 'Summit' }, { value: 'exhibition', label: 'Exhibition' },
  { value: 'startup_event', label: 'Startup event' }, { value: 'investor_meetings', label: 'Investor meetings' },
  { value: 'workshop', label: 'Workshop' }, { value: 'networking', label: 'Networking' },
];
export const typeLabel = (v) => EVENT_TYPES.find((t) => t.value === v)?.label || v || '—';
export const TIME_ZONES = [
  { value: 'Africa/Cairo', label: 'Africa/Cairo (GMT+2)' }, { value: 'Asia/Riyadh', label: 'Asia/Riyadh (GMT+3)' },
  { value: 'Asia/Dubai', label: 'Asia/Dubai (GMT+4)' }, { value: 'Europe/London', label: 'Europe/London (GMT+0)' },
];
export const tzLabel = (v) => TIME_ZONES.find((t) => t.value === v)?.label || v || '—';
export const CURRENCIES = [
  { value: 'EGP', label: 'EGP — Egyptian pound' }, { value: 'SAR', label: 'SAR — Saudi riyal' },
  { value: 'AED', label: 'AED — UAE dirham' }, { value: 'USD', label: 'USD — US dollar' },
];
export const currencyLabel = (v) => CURRENCIES.find((c) => c.value === v)?.label || v || '—';
export const FALLBACKS = [
  { value: 'ar-en', label: 'Arabic → English' },
  { value: 'en-ar', label: 'English → Arabic' },
  { value: 'none', label: 'No fallback' },
];
export const CONTENT_LANGUAGES = ['English, Arabic', 'English only', 'Arabic only'];
export const DATE_FORMATS = ['12 Mar 2026 · 24-hour', '03/12/2026 · 12-hour', '2026-03-12 · 24-hour'];
export const CITIES = ['Cairo', 'Alexandria', 'Giza', 'Riyadh', 'Jeddah', 'Dubai', 'Abu Dhabi'];
export const COUNTRY_OF_CITY = { Cairo: 'EG', Alexandria: 'EG', Giza: 'EG', Riyadh: 'SA', Jeddah: 'SA', Dubai: 'AE', 'Abu Dhabi': 'AE' };

/** Next status in the lifecycle (PL-006), or null when archived. */
export const nextStatus = (s) => STATUSES[STATUSES.indexOf(s) + 1] || null;

export const CREATE_STEPS = [
  { title: 'Basics' },
  { title: 'Venues, zones & tracks' },
  { title: 'Localization, currency & legal' },
  { title: 'Review & create' },
];

/** Backend 422 field names → form keys. */
export const EVENT_FIELD_MAP = {
  name: 'nameEn', 'name.en': 'nameEn', 'name.ar': 'nameAr', shortDescription: 'shortEn', 'shortDescription.en': 'shortEn', 'shortDescription.ar': 'shortAr',
  startsAt: 'startDate', endsAt: 'endDate', slug: 'slug', type: 'type', timezone: 'timezone', currency: 'currency', city: 'city', venueSummary: 'venueName',
  legalNotices: 'termsEn',
};

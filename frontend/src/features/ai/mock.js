export const copilotMock = {
  kpis: [
    { key: 'q', label: 'Questions today', value: '1,920', hint: 'Arabic / English (AIC-001)', icon: 'help', tint: 'purple' },
    { key: 'g', label: 'Grounded answers', value: '96%', hint: 'cite a published source (§2.4)', icon: 'check', tint: 'lime' },
    { key: 'f', label: 'Fallbacks', value: '74', hint: 'sent to Help page (DEC-M8-02)', icon: 'warn', tint: 'warning' },
    { key: 'l', label: 'Latency p95', value: '6.2 s', hint: 'NFR-04', icon: 'clock', tint: 'teal' },
  ],
  enabled: true,
  budget: { cap: 12000, used: 7450, resets: '1 Apr' },
  enforced: [
    'Only published, event-scoped content',
    'Every answer links its source',
    'No payments, refunds or bookings from chat',
    'Handoff to Help page when unsure',
  ],
};

export const sourcesMock = [
  { id: 's1', name: 'Agenda & sessions', type: 'Text', use: 'Search + citations', items: 42, verified: '12 Mar 14:30', rule: 'Live (on publish)', included: true },
  { id: 's2', name: 'Venue, rooms & maps', type: 'Text', use: 'Search + citations', items: 31, verified: '11 Mar 09:00', rule: 'Re-check daily', included: true },
  { id: 's3', name: 'Ticket & pass rules', type: 'API', use: 'Backend API only (AIC-004)', items: 6, verified: 'Live', rule: 'Always live', included: true },
  { id: 's4', name: 'Event FAQ', type: 'Text', use: 'Search + citations', items: 48, verified: '12 Mar 08:10', rule: 'Live (on publish)', included: true },
  { id: 's5', name: 'Practical info pages', type: 'Text', use: 'Search + citations', items: 9, verified: '3 Mar 12:00', rule: 'Re-check weekly', included: true },
  { id: 's6', name: 'Published news', type: 'Text', use: 'Search + citations', items: 12, verified: '12 Mar 10:05', rule: 'Live (on approval)', included: true },
  { id: 's7', name: 'Exhibitor descriptions', type: 'Text', use: 'Search · untrusted text', items: 24, verified: '10 Mar 18:00', rule: '—', included: false },
];

export const faqMock = [
  { id: 'f1', q: 'Where can I park on Day 1?', lang: 'EN · AR', status: 'Published', verified: '12 Mar' },
  { id: 'f2', q: 'Is the lounge included in Business?', lang: 'EN · AR', status: 'Published', verified: '11 Mar' },
  { id: 'f3', q: 'Can I bring a laptop to workshops?', lang: 'EN', status: 'Draft', verified: '—' },
  { id: 'f4', q: 'Is there a prayer room?', lang: 'EN · AR', status: 'Published', verified: '10 Mar' },
  { id: 'f5', q: 'What time does registration open?', lang: 'EN · AR', status: 'Published', verified: '1 Mar' },
];

export const fallbackMock = {
  situations: [
    { id: 'a', situation: 'Provider timeout', gets: 'Static search link (§7.2)' },
    { id: 'b', situation: 'AI budget reached', gets: 'Regular app search (UAT-24)' },
    { id: 'c', situation: 'Policy conflict', gets: 'Backend rule wins and is flagged (§7.2)' },
  ],
  timeout: '30 s (NFR-04)',
  rate: '30 questions per hour, then app search',
};

export const diagnosticsMock = [
  { id: 'q_8f21', time: '14:31', lang: 'AR', confidence: 'Grounded', sources: 'venue_12 v4, faq_33 v2', tools: 'getVenueInfo', model: 'v1.3', latency: '4.1 s', rating: '👍' },
  { id: 'q_8f20', time: '14:30', lang: 'EN', confidence: 'Grounded', sources: 'ses_118 v6', tools: 'getSession, getMyTicketRights', model: 'v1.3', latency: '5.8 s', rating: '—' },
  { id: 'q_8f1e', time: '14:29', lang: 'EN', confidence: 'Partial', sources: 'faq_09 v1', tools: 'searchAgenda', model: 'v1.3', latency: '7.2 s', rating: '—' },
  { id: 'q_8f1d', time: '14:28', lang: 'AR', confidence: 'Grounded', sources: 'ses_090 v2', tools: 'searchAgenda', model: 'v1.3', latency: '3.0 s', rating: '👍' },
  { id: 'q_8f1c', time: '14:26', lang: 'EN', confidence: 'Unsupported', sources: '—', tools: '—', model: 'v1.3', latency: '30 s', rating: '—', fallback: true },
];

export const matchMock = {
  enabled: true,
  roles: [
    { id: 'visitor', role: 'Visitor', discoverable: false, request: 'No', suggested: false },
    { id: 'standard', role: 'Standard', discoverable: true, request: 'Yes', suggested: true },
    { id: 'engage', role: 'Engage', discoverable: true, request: 'Yes', suggested: true },
    { id: 'business', role: 'Business', discoverable: true, request: 'Yes', suggested: true },
    { id: 'exhibitor', role: 'Exhibitor', discoverable: true, request: 'Yes', suggested: true },
    { id: 'investor', role: 'Investor', discoverable: true, request: 'Yes', suggested: true },
  ],
  enforced: [
    'Only attendees with current networking consent (NW-001)',
    'Hidden, opted-out, blocked, inactive and ineligible people excluded (AIM-003, NW-006)',
    'Professional-fit features only — no protected or sensitive attributes (AIM-005)',
    'Every suggestion shows at least one reason',
  ],
};

export const weightsMock = {
  factors: [
    { id: 'obj', name: 'Compatible meeting objectives', def: 20, value: 25, reason: 'Complementary goals' },
    { id: 'role', name: 'Role complementarity', def: 25, value: 30, reason: 'Investor ↔ founder' },
    { id: 'int', name: 'Shared professional interests', def: 25, value: 25, reason: 'Shared fintech interest' },
    { id: 'sec', name: 'Sector relevance', def: 15, value: 15, reason: 'Same sector' },
    { id: 'stg', name: 'Stage / geographic relevance', def: 10, value: 10, reason: 'Seed stage · MENA' },
    { id: 'lng', name: 'Preferred working language', def: 5, value: 5, reason: 'Speaks Arabic' },
  ],
  never: ['Sensitive demographics', 'Private messages', 'Inferred political or religious traits', 'Other non-job-relevant personal information'],
};

export const analyticsMock = {
  kpis: [
    { key: 'o', label: 'Opted in to AI ranking', value: '1,142', hint: 'of networking-consented', icon: 'users', tint: 'purple' },
    { key: 'v', label: 'Suggestion views', value: '18,400', hint: 'match_impression (§13.2)', icon: 'eye', tint: 'teal' },
    { key: 'r', label: 'Meeting requests', value: '312', hint: 'meeting_requested', icon: 'cal', tint: 'navy' },
    { key: 'a', label: 'Accepted', value: '198', hint: 'request → accepted', icon: 'check', tint: 'lime' },
  ],
  reasons: [
    { id: 1, name: 'Complementary goals', shown: 6210, requests: 121, accepted: 78, pct: 64 },
    { id: 2, name: 'Shared interest', shown: 5480, requests: 96, accepted: 61, pct: 64 },
    { id: 3, name: 'Same sector', shown: 3900, requests: 52, accepted: 33, pct: 63 },
    { id: 4, name: 'Language', shown: 1100, requests: 18, accepted: 11, pct: 61 },
  ],
};

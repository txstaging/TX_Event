// Sidebar structure of the Admin UI (Figma "Sidebar"). Add a screen group here — nothing else needs to change.
// `match` = path prefix(es) that keep the item highlighted for nested screens.
export const NAV = [
  { group: 'Overview', items: [{ label: 'Dashboard', icon: 'dash', to: '/dashboard' }] },
  {
    group: 'Event setup',
    items: [
      { label: 'Events', icon: 'cal', to: '/events' },
      { label: 'Agenda & Sessions', icon: 'clock', to: '/agenda' },
      { label: 'Speakers & Exhibitors', icon: 'mic', to: '/speakers', match: ['/speakers', '/exhibitors', '/import'] },
    ],
  },
  {
    group: 'Audience & commerce',
    items: [
      { label: 'Registration & Attendees', icon: 'users', to: '/attendees', match: ['/attendees', '/registration'] },
      { label: 'Tickets & Orders', icon: 'ticket', to: '/orders', match: ['/orders', '/passes', '/refunds'] },
      { label: 'Check-in', icon: 'scan', to: '/check-in' },
    ],
  },
  {
    group: 'Engagement & AI',
    items: [
      { label: 'News & Editorial', icon: 'news', to: '/news' },
      { label: 'Notifications', icon: 'bell', to: '/notifications' },
      { label: 'AI Copilot', icon: 'spark', to: '/ai/copilot', match: ['/ai/copilot'] },
      { label: 'AI Matchmaking', icon: 'link', to: '/ai/matchmaking', match: ['/ai/matchmaking'] },
    ],
  },
  {
    group: 'Insights & admin',
    items: [
      { label: 'Reports & Analytics', icon: 'chart', to: '/reports' },
      { label: 'Roles & Audit', icon: 'shield', to: '/team', match: ['/team', '/roles', '/audit'] },
      { label: 'Settings', icon: 'gear', to: '/settings' },
    ],
  },
];

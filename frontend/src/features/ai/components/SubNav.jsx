'use client';

import { NavLink } from '@/lib/router';
import s from './SubNav.module.css';

export const COPILOT_TABS = [
  { to: '/ai/copilot', label: 'Status & guardrails', end: true },
  { to: '/ai/copilot/sources', label: 'Knowledge sources' },
  { to: '/ai/copilot/faq', label: 'FAQ' },
  { to: '/ai/copilot/fallback', label: 'Fallback & handoff' },
  { to: '/ai/copilot/diagnostics', label: 'Diagnostics' },
];
export const MATCH_TABS = [
  { to: '/ai/matchmaking', label: 'Settings & eligibility', end: true },
  { to: '/ai/matchmaking/weights', label: 'Ranking weights' },
  { to: '/ai/matchmaking/analytics', label: 'Analytics' },
];

/** Route-based underlined tabs shared by the Copilot and Matchmaking screens. */
export default function SubNav({ items, label }) {
  return (
    <nav className={s.nav} aria-label={label}>
      {items.map((t) => <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `${s.tab} ${isActive ? s.on : ''}`}>{t.label}</NavLink>)}
    </nav>
  );
}

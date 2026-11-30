'use client';

import { useLocation, useNavigate } from '@/lib/router';
import { Tabs } from '@/components/ui';

const ITEMS = [
  { value: '/team', label: 'Team' },
  { value: '/roles', label: 'Roles & permissions' },
  { value: '/audit', label: 'Audit log' },
];

/** Team | Roles & permissions | Audit log — sub-navigation between the three "Roles & Audit" routes. */
export default function AdminTabs({ teamCount }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const items = ITEMS.map((i) => (i.value === '/team' && teamCount != null ? { ...i, count: teamCount } : i));
  return <Tabs items={items} value={items.find((i) => pathname.startsWith(i.value))?.value} onChange={(to) => navigate(to)} />;
}

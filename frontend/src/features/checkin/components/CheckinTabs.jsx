'use client';

import { useLocation, useNavigate } from '@/lib/router';
import { Tabs } from '@/components/ui';

const ITEMS = [
  { value: '/check-in', label: 'Overview' },
  { value: '/check-in/scans', label: 'Scan log' },
  { value: '/check-in/devices', label: 'Devices & assignment' },
  { value: '/check-in/sync', label: 'Offline sync & conflicts' },
];

/** Sub-navigation shared by the four check-in screens (route based). */
export default function CheckinTabs() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const value = ITEMS.find((i) => i.value === pathname.replace(/\/$/, ''))?.value ?? '/check-in';
  return <Tabs items={ITEMS} value={value} onChange={navigate} />;
}

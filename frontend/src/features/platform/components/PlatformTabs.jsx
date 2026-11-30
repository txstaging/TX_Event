'use client';

import { useNavigate } from '@/lib/router';
import { Tabs } from '@/components/ui';

/** Organizations | All events switcher shared by PA-01 and PA-02 (each tab is its own route). */
export default function PlatformTabs({ active, counts }) {
  const nav = useNavigate();
  return (
    <Tabs value={active} onChange={(v) => nav(`/platform/${v}`)}
      items={[{ value: 'organizations', label: 'Organizations', count: counts.organizations }, { value: 'events', label: 'All events', count: counts.events }]} />
  );
}

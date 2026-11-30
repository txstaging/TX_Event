'use client';

import { useLocation, useNavigate } from '@/lib/router';
import { Tabs, useToast } from '@/components/ui';

/** Sub-navigation shared by the directory list screens (Speakers | Exhibitors | Categories). */
export default function DirectoryTabs({ speakerCount, partnerCount }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const value = pathname.startsWith('/exhibitors') ? 'exhibitors' : 'speakers';
  return (
    <Tabs
      value={value}
      items={[
        { value: 'speakers', label: 'Speakers & mentors', count: speakerCount },
        { value: 'exhibitors', label: 'Exhibitors & sponsors', count: partnerCount },
        { value: 'categories', label: 'Categories & booths' },
      ]}
      onChange={(v) => (v === 'categories' ? toast.info('Categories & booths are coming soon') : navigate(`/${v}`))}
    />
  );
}

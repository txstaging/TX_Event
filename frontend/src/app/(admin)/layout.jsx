import { Suspense } from 'react';
import AuthGate from '@/components/layout/AuthGate';
import AppShell from '@/components/layout/AppShell';
import Skeleton from '@/components/ui/Skeleton';

// Every organizer-console screen lives under app/(admin)/… : signed-in users only, inside the sidebar + top bar.
export default function AdminLayout({ children }) {
  return (
    <AuthGate>
      <AppShell>
        <Suspense fallback={<div className="stack"><Skeleton height={32} width="40%" /><Skeleton height={160} radius={16} /><Skeleton height={260} radius={16} /></div>}>
          {children}
        </Suspense>
      </AppShell>
    </AuthGate>
  );
}

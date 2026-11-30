'use client';
import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from '@/app/session';
import { DATA_SOURCE, tokens } from '@/lib/api';
import Skeleton from '@/components/ui/Skeleton';

/**
 * Keeps signed-out visitors out of the console: no session → /login, signed in without a chosen event → /login/choose
 * (platform admins don't need an event and may only use /platform/*). Renders a skeleton until the session is read.
 */
export default function AuthGate({ children }) {
  const { ready, user, event, memberships } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const mock = DATA_SOURCE === 'mock';
  const signedIn = mock || (ready && tokens.has() && !!user?.email);
  const needsEvent = !mock && signedIn && !event && !user?.isPlatformAdmin;
  const platformOnly = !mock && signedIn && !event && user?.isPlatformAdmin && !pathname.startsWith('/platform');

  useEffect(() => {
    if (!ready) return;
    if (!signedIn) router.replace('/login');
    else if (needsEvent) router.replace(memberships?.length ? '/login/choose' : '/login/disabled');
    else if (platformOnly) router.replace('/platform/organizations');
  }, [ready, signedIn, needsEvent, platformOnly, memberships, router]);

  if (!ready || !signedIn || needsEvent || platformOnly) {
    return <div className="stack" style={{ padding: 32 }}><Skeleton height={32} width="40%" /><Skeleton height={160} radius={16} /></div>;
  }
  return children;
}

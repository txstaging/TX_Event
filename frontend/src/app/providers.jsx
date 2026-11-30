'use client';
import { SessionProvider } from '@/app/session';
import { ToastProvider } from '@/components/ui/Toast';

/** App-wide client providers (current user/event, toasts). Used once, by the root layout. */
export default function Providers({ children }) {
  return (
    <SessionProvider>
      <ToastProvider>{children}</ToastProvider>
    </SessionProvider>
  );
}

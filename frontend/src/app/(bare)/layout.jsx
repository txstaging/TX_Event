import { Suspense } from 'react';

// Full-screen pages without the console chrome (sign-in flow): app/(bare)/login/…
export default function BareLayout({ children }) {
  return <Suspense>{children}</Suspense>;
}

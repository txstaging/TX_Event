'use client';

import { Button, Icon } from '@/components/ui';
import AuthLayout from './components/AuthLayout';
import a from './auth.module.css';

/** AU-L6 Account turned off. */
export default function AccountDisabledPage() {
  return (
    <AuthLayout>
      <span className={`${a.badgeIcon} ${a.errIcon}`}><Icon name="x" size={18} /></span>
      <h1 className={a.title}>This account is turned off</h1>
      <p className={a.sub}>Your organization’s owner turned it off. Contact them to turn it back on.</p>
      <Button to="/login" className={a.full}>Back to sign in</Button>
    </AuthLayout>
  );
}

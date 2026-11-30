'use client';

import { useState } from 'react';
import { Link } from '@/lib/router';
import { Button, Field, Icon, Input } from '@/components/ui';
import AuthLayout from './components/AuthLayout';
import { authApi } from './api';
import a from './auth.module.css';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** AU-L3 Reset password — link sent. Step 1 asks for the email, step 2 is the confirmation frame. */
export default function ResetPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!EMAIL_RE.test(email.trim())) return setError(email.trim() ? 'Enter a valid email, like you@company.com' : 'Enter your email');
    setError('');
    setBusy(true);
    try { await authApi.forgot(email.trim()); } catch { /* same answer whether or not the account exists */ }
    setBusy(false);
    setSentTo(email.trim());
  };

  if (sentTo) {
    return (
      <AuthLayout>
        <span className={`${a.badgeIcon} ${a.okIcon}`}><Icon name="send" size={18} /></span>
        <h1 className={a.title}>Check your email</h1>
        <p className={a.sub}>If an account exists for {sentTo}, we sent a link to reset your password. The link works for 30 minutes.</p>
        <Button to="/login" className={a.full}>Back to sign in</Button>
        <p className={a.center}>Wrong email? <button type="button" className={a.link} onClick={() => setSentTo(null)}>Try another email</button></p>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout>
      <h1 className={a.title}>Reset your password</h1>
      <p className={a.sub}>Enter your sign-in email and we will send you a reset link.</p>
      <form className={a.form} onSubmit={submit} noValidate>
        <Field label="Email" error={error}>
          {(p) => <Input {...p} type="email" autoComplete="username" placeholder="you@company.com" value={email} invalid={!!error} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Button variant="primary" type="submit" loading={busy} className={a.full}>Send reset link</Button>
      </form>
      <p className={a.center}><Link to="/login" className={a.link}>Back to sign in</Link></p>
    </AuthLayout>
  );
}

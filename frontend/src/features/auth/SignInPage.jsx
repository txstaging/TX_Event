'use client';

import { useState } from 'react';
import { Link, useNavigate } from '@/lib/router';
import { Banner, Button, Checkbox, Field, Icon, Input } from '@/components/ui';
import { useSession } from '@/app/session';
import AuthLayout from './components/AuthLayout';
import PasswordInput from './components/PasswordInput';
import { authApi } from './api';
import a from './auth.module.css';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** AU-L1 Sign in (+ AU-L1e wrong password). */
export default function SignInPage() {
  const nav = useNavigate();
  const { setSession } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [keep, setKeep] = useState(false);
  const [errors, setErrors] = useState({});
  const [banner, setBanner] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const next = {};
    if (!email.trim()) next.email = 'Enter your email';
    else if (!EMAIL_RE.test(email.trim())) next.email = 'Enter a valid email, like you@company.com';
    if (!password) next.password = 'Enter your password';
    setErrors(next);
    setBanner(null);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const { user, memberships } = await authApi.login({ email: email.trim(), password });
      const only = memberships.length === 1 ? memberships[0] : null;
      setSession({
        user: only ? { ...user, role: only.role, roleKey: only.roleKey } : user,
        event: only ? { id: only.id, name: only.event, status: only.status } : null,
        memberships,
      });
      if (user.mustChangePassword) nav('/login/first');
      else if (user.isPlatformAdmin && !memberships.length) nav('/platform/organizations');
      else nav(memberships.length > 1 ? '/login/choose' : '/dashboard');
    } catch (err) {
      if (err.code === 'ACCOUNT_DISABLED') return nav('/login/disabled');
      if (err.code === 'INVITE_PENDING') return nav('/login/first');
      if (err.code === 'ACCOUNT_LOCKED') setBanner({ title: 'Account paused', text: 'Too many tries. Please wait 15 minutes or reset your password.' });
      else if (err.status === 401 || err.code === 'INVALID_CREDENTIALS') {
        setBanner({ title: 'Email or password is incorrect', text: 'Try again, or reset your password. After 5 tries sign-in pauses for 15 minutes.' });
        setErrors({ password: 'Check your password and try again' });
      } else setBanner({ title: 'Could not sign in', text: err.message });
    } finally { setBusy(false); }
  };

  return (
    <AuthLayout>
      <h1 className={a.title}>Sign in</h1>
      <p className={a.sub}>Use the email and password from your welcome email.</p>
      <form className={a.form} onSubmit={submit} noValidate>
        {banner && (
          <Banner tone="error" icon="x-circle" title={banner.title}
            action={<button type="button" className={a.close} onClick={() => setBanner(null)} aria-label="Dismiss"><Icon name="x" size={16} /></button>}>
            {banner.text}
          </Banner>
        )}
        <Field label="Email" error={errors.email}>
          {(p) => <Input {...p} type="email" autoComplete="username" placeholder="you@company.com" value={email} invalid={!!errors.email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label="Password" error={errors.password}>
          {(p) => <PasswordInput {...p} autoComplete="current-password" placeholder="••••••••" value={password} invalid={!!errors.password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <div className={a.row}>
          <Checkbox label="Keep me signed in" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          <Link to="/login/reset" className={a.link}>Forgot password?</Link>
        </div>
        <Button variant="primary" type="submit" loading={busy} className={a.full}>Sign in</Button>
      </form>
      <p className={a.note}>No self sign-up. Your organization’s owner creates your account — the platform team creates owners’ accounts.</p>
    </AuthLayout>
  );
}

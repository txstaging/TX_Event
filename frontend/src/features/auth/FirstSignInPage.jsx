'use client';

import { useState } from 'react';
import { useNavigate, useSearchParams } from '@/lib/router';
import { Avatar, Button, Field, Input, useToast } from '@/components/ui';
import { useAsync } from '@/lib/hooks';
import AuthLayout from './components/AuthLayout';
import PasswordInput from './components/PasswordInput';
import { authApi } from './api';
import a from './auth.module.css';

/** AU-L4 First sign-in — set a new password. */
export default function FirstSignInPage() {
  const nav = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const { data: inv } = useAsync(() => authApi.invite(params.get('token')), []);
  const [f, setF] = useState({ temp: '', next: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    const er = {};
    if (!f.temp) er.temp = 'Enter the temporary password from your email';
    if (f.next.length < 10 || !/\d/.test(f.next)) er.next = 'Use at least 10 characters with a number';
    if (f.confirm !== f.next) er.confirm = 'Passwords do not match';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    try {
      await authApi.setPassword({ token: params.get('token'), newPassword: f.next });
      toast.success('Password saved');
      nav('/login');
    } catch (err) { setErrors({ temp: err.message }); } finally { setBusy(false); }
  };

  return (
    <AuthLayout>
      {inv && (
        <div className={a.welcome}>
          <Avatar name={inv.initials.split("").join(" ")} size={36} />
          <div><b>Welcome, {inv.firstName}</b><p>{inv.role} · {inv.event} · {inv.org}</p></div>
        </div>
      )}
      <h1 className={a.title}>Set a new password</h1>
      <form className={a.form} onSubmit={submit} noValidate>
        <Field label="Email" hint="Your sign-in email">
          {(p) => <Input {...p} type="email" value={inv?.email || ''} readOnly disabled />}
        </Field>
        <Field label="Temporary password" error={errors.temp}>
          {(p) => <PasswordInput {...p} autoComplete="current-password" value={f.temp} invalid={!!errors.temp} onChange={set('temp')} />}
        </Field>
        <Field label="New password" hint="At least 10 characters with a number" error={errors.next}>
          {(p) => <PasswordInput {...p} autoComplete="new-password" value={f.next} invalid={!!errors.next} onChange={set('next')} />}
        </Field>
        <Field label="Confirm new password" error={errors.confirm}>
          {(p) => <PasswordInput {...p} autoComplete="new-password" value={f.confirm} invalid={!!errors.confirm} onChange={set('confirm')} />}
        </Field>
        <Button variant="primary" type="submit" loading={busy} className={a.full}>Save &amp; continue</Button>
      </form>
    </AuthLayout>
  );
}

'use client';

import { useState } from 'react';
import { useNavigate } from '@/lib/router';
import { Avatar, Button, EventStatusBadge, Skeleton } from '@/components/ui';
import { useSession } from '@/app/session';
import { useAsync } from '@/lib/hooks';
import AuthLayout from './components/AuthLayout';
import { authApi } from './api';
import a from './auth.module.css';

/** AU-L7 Choose organization & event. */
export default function ChooseWorkspacePage() {
  const nav = useNavigate();
  const { setSession, memberships, ready } = useSession();
  const { data, loading } = useAsync(() => (memberships?.length ? memberships : authApi.choices()), [ready, memberships?.length]);
  const [picked, setPicked] = useState(null);
  const sel = picked ?? data?.[0]?.id;

  const go = () => {
    const c = data.find((x) => x.id === sel);
    setSession((s) => ({ ...s, event: { id: c.id, name: c.event, status: c.status }, user: { ...s.user, role: c.role, roleKey: c.roleKey } }));
    nav('/dashboard');
  };

  return (
    <AuthLayout>
      <h1 className={a.title}>Where do you want to work?</h1>
      <p className={a.sub}>You have access to more than one event. Your role can differ per event.</p>
      {loading || !data ? <Skeleton height={200} /> : (
        <ul className={a.choices} role="radiogroup" aria-label="Organization and event">
          {data.map((c) => (
            <li key={c.id}>
              <button type="button" role="radio" aria-checked={sel === c.id} className={a.choice} onClick={() => setPicked(c.id)}>
                <Avatar name={c.org} size={32} />
                <span className={a.choiceText}><b>{c.event}</b><span>{c.org} · {c.role}</span></span>
                <EventStatusBadge status={c.status} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Button variant="primary" className={a.full} disabled={!data} onClick={go}>Continue</Button>
    </AuthLayout>
  );
}

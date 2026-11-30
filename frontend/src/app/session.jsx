'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { DATA_SOURCE, http, sessionStore, tokens } from '@/lib/api';

// Who is signed in and which event the console is working on. Persisted in localStorage (lib/api.js `sessionStore`);
// `ready` turns true once it has been read in the browser. Screens read it with useSession().
//   user:  { id, name, email, role (label), roleKey, isPlatformAdmin }
//   event: { id, name, status } | null      memberships: [{ id, event, org, role, status, initials }]
const DEMO = {
  user: { name: 'Sara Mahmoud', role: 'Organizer owner', email: 'sara@txevents.example' },
  event: { id: 'evt-ffs-2026', name: 'Future Founders Summit 2026', status: 'Open' },
  memberships: [],
};
const EMPTY = { user: { name: '', role: '', email: '' }, event: null, memberships: [] };

const Ctx = createContext({ ...EMPTY, ready: false, setSession: () => {}, signOut: async () => {} });

export function SessionProvider({ children }) {
  const [state, setState] = useState({ ...EMPTY, ready: false });

  useEffect(() => {
    const stored = sessionStore.load();
    setState({ ...(stored || (DATA_SOURCE === 'mock' ? DEMO : EMPTY)), ready: true });
    const onOut = () => setState({ ...EMPTY, ready: true });
    window.addEventListener('tx:signed-out', onOut);
    return () => window.removeEventListener('tx:signed-out', onOut);
  }, []);

  // setSession(next | (prev) => next) — persists synchronously so api calls made right after see the new event.
  const setSession = useCallback((next) => {
    setState((prev) => {
      const { ready, ...rest } = prev;
      const merged = typeof next === 'function' ? next(rest) : next;
      sessionStore.save(merged);
      return { ...merged, ready: true };
    });
  }, []);

  const signOut = useCallback(async () => {
    try { if (DATA_SOURCE === 'api' && tokens.get()) await http('/auth/logout', { method: 'POST' }); } catch { /* already signed out */ }
    tokens.clear(); sessionStore.clear();
    setState({ ...EMPTY, ready: true });
  }, []);

  const value = useMemo(() => ({ ...state, setSession, signOut }), [state, setSession, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useSession = () => useContext(Ctx);

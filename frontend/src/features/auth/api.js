import { ApiError, DATA_SOURCE, http, tokens } from '@/lib/api';
import { DEMO_EMAIL, DEMO_PASSWORD, DISABLED_EMAIL, choices, demoUser, invite } from './mock';

const delay = (v) => new Promise((r) => setTimeout(() => r(v), 350));
const fail = (status, code, message) => Promise.reject(new ApiError(status, { error: { code, message } }));
const txt = (v) => (v && typeof v === 'object' ? v.en || v.ar : v);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export const ROLE_LABEL = {
  owner: 'Organizer owner', event_manager: 'Event manager', finance: 'Finance', gate_staff: 'Gate staff',
  exhibitor_admin: 'Exhibitor admin', speaker: 'Speaker',
};
export const roleLabel = (key, isPlatformAdmin) => (isPlatformAdmin ? 'Platform admin' : ROLE_LABEL[key] || cap(String(key || '').replace(/_/g, ' ')));

/** Backend login result → { user, memberships } as the sign-in screens and the session expect them. */
export const fromApi = (d) => {
  const isPlatformAdmin = !!d.user?.isPlatformAdmin;
  const first = d.memberships?.[0];
  return {
    user: {
      id: d.user?.id, name: d.user?.fullName || d.user?.email, email: d.user?.email, isPlatformAdmin,
      roleKey: first?.role, role: roleLabel(first?.role, isPlatformAdmin), mustChangePassword: !!d.user?.mustChangePassword,
    },
    memberships: (d.memberships || []).map((m) => ({
      id: m.event?.id || m.organization?.id,
      event: txt(m.event?.name) || txt(m.organization?.name) || '—',
      org: txt(m.organization?.name) || '',
      role: roleLabel(m.role),
      roleKey: m.role,
      status: cap(m.event?.status) || 'Open',
      initials: String(txt(m.organization?.name) || 'TX').slice(0, 2).toUpperCase(),
    })),
  };
};

export const authApi = {
  async login({ email, password }) {
    if (DATA_SOURCE === 'api') {
      const d = await http('/auth/staff/login', { method: 'POST', body: { email, password, deviceLabel: 'Admin web' }, auth: false });
      tokens.set(d.accessToken, d.refreshToken);
      return fromApi(d);
    }
    if (email.toLowerCase() === DISABLED_EMAIL) return delay().then(() => fail(403, 'ACCOUNT_DISABLED', 'Account turned off'));
    if (email.toLowerCase() === DEMO_EMAIL && password === DEMO_PASSWORD) {
      tokens.set('mock-token', 'mock-refresh');
      return delay({ user: demoUser, memberships: choices.slice(0, 1) });
    }
    return delay().then(() => fail(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect'));
  },
  async forgot(email) {
    if (DATA_SOURCE === 'api') return http('/auth/password/forgot', { method: 'POST', body: { email }, auth: false });
    return delay({ ok: true });
  },
  async invite(token) {
    if (DATA_SOURCE === 'api' && token) {
      const d = await http(`/auth/invite/${encodeURIComponent(token)}`, { auth: false });
      const r = d.roles?.[0] || {};
      return {
        firstName: String(d.fullName || d.email || '').split(' ')[0], initials: String(d.fullName || d.email || '?').slice(0, 2).toUpperCase(),
        role: roleLabel(r.role), event: txt(r.event?.name) || txt(r.event) || '', org: txt(r.organization?.name) || txt(r.organization) || '', email: d.email,
      };
    }
    return delay(invite);
  },
  async setPassword({ token, newPassword }) {
    if (DATA_SOURCE === 'api' && token) return http('/auth/password/reset', { method: 'POST', body: { token, newPassword }, auth: false });
    return delay({ ok: true });
  },
  /** Memberships of the signed-in user (used when the page is reloaded on the "choose event" screen). */
  async choices() {
    if (DATA_SOURCE === 'api') return fromApi({ user: {}, memberships: await http('/auth/memberships') }).memberships;
    return delay(choices);
  },
};

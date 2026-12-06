'use client';

import { Icon } from '@/components/ui';
const logo = '/brand/logo-white.svg';
import s from './AuthLayout.module.css';

const POINTS = ['One sign-in for every role', 'Access given by your organization’s owner', 'Every action is recorded'];

/** Split screen shared by every AU-L* frame: navy brand panel + form panel. */
export default function AuthLayout({ children }) {
  return (
    <div className={s.page}>
      <aside className={s.brand}>
        <img className={s.logo} src={logo} alt="TX EVENTS" width="99" height="72" />
        <div className={s.spacer} />
        <h2 className={s.headline}>Run every event in one place</h2>
        <p className={s.lead}>Agenda, tickets, check-in, news and AI for organizers — in English and Arabic.</p>
        <ul className={s.points}>
          {POINTS.map((p) => <li key={p}><Icon name="check" size={18} />{p}</li>)}
        </ul>
        <div className={s.gap} />
        <p className={s.copy}>© 2026 Transformix · TX EVENTS</p>
      </aside>
      <main className={s.panel}>
        <div className={s.form}>{children}</div>
      </main>
    </div>
  );
}

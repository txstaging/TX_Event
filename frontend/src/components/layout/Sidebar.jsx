'use client';
import { NavLink, useLocation } from '@/lib/router';
import { NAV } from '@/app/nav';
import { cn } from '@/lib/cn';
import Icon from '@/components/ui/Icon';
const logo = '/brand/logo-white.png';
import s from './Sidebar.module.css';

const isActive = (item, pathname) => (item.match || [item.to]).some((p) => pathname === p || pathname.startsWith(`${p}/`));

/** Dark navy navigation. On small screens it is an off-canvas drawer controlled by AppShell. */
export default function Sidebar({ open, onNavigate }) {
  const { pathname } = useLocation();
  return (
    <>
      {open && <div className={s.scrim} onClick={onNavigate} aria-hidden />}
      <aside className={cn(s.sidebar, open && s.open)} aria-label="Main navigation">
        <img className={s.logo} src={logo} alt="TX EVENTS" width="66" height="48" />
        <nav className={s.nav}>
          {NAV.map((g) => (
            <div key={g.group}>
              <p className={s.group}>{g.group}</p>
              {g.items.map((it) => (
                <NavLink key={it.to} to={it.to} onClick={onNavigate} className={cn(s.item, isActive(it, pathname) && s.active)} aria-current={isActive(it, pathname) ? 'page' : undefined}>
                  <Icon name={it.icon} size={18} />
                  <span className={s.label}>{it.label}</span>
                  {it.badge ? <span className={s.badge}>{it.badge}</span> : null}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className={s.help}>
          <b>Need help?</b>
          <span>Guides for organizers and staff</span>
        </div>
      </aside>
    </>
  );
}

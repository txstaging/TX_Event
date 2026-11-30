'use client';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@/lib/router';
import Icon from '@/components/ui/Icon';
import Avatar from '@/components/ui/Avatar';
import SearchInput from '@/components/ui/SearchInput';
import { useSession } from '@/app/session';
import s from './Topbar.module.css';

export default function Topbar({ onMenu }) {
  const { user, event, memberships, signOut } = useSession();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!menu) return undefined;
    const off = (e) => !ref.current?.contains(e.target) && setMenu(false);
    const esc = (e) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [menu]);

  const leave = async () => { await signOut(); navigate('/login', { replace: true }); };
  const switchEvent = () => navigate(memberships?.length > 1 ? '/login/choose' : '/events');

  return (
    <header className={s.bar}>
      <button className={s.menu} onClick={onMenu} aria-label="Open navigation"><span /><span /><span /></button>
      <button className={s.event} onClick={switchEvent} title="Switch event">
        <i className={s.dot} />
        <span className={s.eventText}><small>Current event</small><b>{event?.name || (user?.isPlatformAdmin ? 'Platform admin' : '—')}</b></span>
        <Icon name="down" size={16} />
      </button>
      <SearchInput className={s.search} value={q} onChange={setQ} placeholder="Search attendees, sessions, orders…" shortcut="⌘K" aria-label="Global search" />
      <span className={s.spacer} />
      <button className={s.iconBtn} aria-label="Help"><Icon name="help" size={18} /></button>
      <button className={s.iconBtn} aria-label="Notifications" onClick={() => navigate('/notifications')}><Icon name="bell1" size={18} /></button>
      <div className={s.userWrap} ref={ref}>
        <button className={s.user} onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu}>
          <Avatar name={user?.name} size={36} />
          <span className={s.userText}><b>{user?.name}</b><small>{user?.role}</small></span>
        </button>
        {menu && (
          <div className={s.menuPop} role="menu">
            <p className={s.menuHead}><b>{user?.name}</b><small>{user?.email}</small></p>
            <button role="menuitem" onClick={leave}>Sign out</button>
          </div>
        )}
      </div>
    </header>
  );
}

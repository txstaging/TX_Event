'use client';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import s from './AppShell.module.css';

/** Sidebar + top bar + routed page. Every admin screen renders as `children` (see app/(admin)/layout.jsx). */
export default function AppShell({ children }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [pathname]);
  return (
    <div className={s.shell}>
      <Sidebar open={open} onNavigate={() => setOpen(false)} />
      <div className={s.main}>
        <Topbar onMenu={() => setOpen(true)} />
        <main className={s.content} id="main">{children}</main>
      </div>
    </div>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { Link } from '@/lib/router';
import { Icon } from '@/components/ui';
import s from './RowMenu.module.css';

/** Kebab menu for a table row: Edit / Delete. */
export default function RowMenu({ session, onDelete }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const close = () => setOpen(false);
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [open]);
  return (
    <div className={s.wrap} ref={ref} onClick={(e) => e.stopPropagation()}>
      <button className={s.btn} aria-label={`Actions for ${session.title}`} aria-haspopup="menu" aria-expanded={open} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPos({ top: r.bottom + 4, right: window.innerWidth - r.right }); setOpen((o) => !o); }}><Icon name="more" size={18} /></button>
      {open && (
        <div className={s.menu} role="menu" style={pos ? { top: pos.top, insetInlineEnd: pos.right } : undefined}>
          <Link role="menuitem" to={`/agenda/sessions/${session.id}`}>Edit session</Link>
          <button role="menuitem" className={s.danger} onClick={() => { setOpen(false); onDelete(session); }}>Delete…</button>
        </div>
      )}
    </div>
  );
}

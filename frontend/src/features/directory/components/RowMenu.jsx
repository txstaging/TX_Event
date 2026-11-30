'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui';
import s from './RowMenu.module.css';

/** "…" actions menu of a table row. items: [{ label, onClick, danger? }] */
export default function RowMenu({ label, items }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className={s.wrap} ref={ref} onClick={(e) => e.stopPropagation()}>
      <button className={s.btn} aria-label={`Actions for ${label}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Icon name="more" size={18} /></button>
      {open && (
        <ul className={s.menu} role="menu">
          {items.map((it) => (
            <li key={it.label} role="none"><button role="menuitem" className={it.danger ? s.danger : undefined} onClick={() => { setOpen(false); it.onClick(); }}>{it.label}</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

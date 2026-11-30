'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/ui';
import s from './RowMenu.module.css';

/** "⋯" row actions. items: [{ label, onClick, danger? }]. The menu is portalled so table scrolling never clips it. */
export default function RowMenu({ label, items }) {
  const btn = useRef(null);
  const [pos, setPos] = useState(null);
  const close = () => setPos(null);

  useEffect(() => {
    if (!pos) return undefined;
    const onKey = (e) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [pos]);

  const toggle = (e) => {
    e.stopPropagation();
    if (pos) return close();
    const r = btn.current.getBoundingClientRect();
    return setPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
  };

  return (
    <>
      <button ref={btn} type="button" className={s.btn} aria-label={label} aria-haspopup="menu" aria-expanded={!!pos} onClick={toggle}><Icon name="more" size={18} /></button>
      {pos && createPortal(
        <>
          <div className={s.scrim} onClick={close} />
          <ul className={s.menu} role="menu" style={{ top: pos.top, insetInlineEnd: pos.right }}>
            {items.map((it) => (
              <li key={it.label} role="none"><button type="button" role="menuitem" className={it.danger ? s.danger : undefined} onClick={() => { close(); it.onClick(); }}>{it.label}</button></li>
            ))}
          </ul>
        </>,
        document.body,
      )}
    </>
  );
}

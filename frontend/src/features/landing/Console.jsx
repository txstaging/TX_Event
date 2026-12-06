'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLanding } from './LandingShell';
import s from './landing.module.css';

const SHOTS = {
  dashboard: '/landing/a/dashboard.webp',
  checkin: '/landing/a/checkin.webp',
  passes: '/landing/a/passes.webp',
  agenda: '/landing/a/agenda.webp',
  news: '/landing/a/news.webp',
  report: '/landing/a/report.webp',
};

/**
 * The organizer console. Tabs swap the screen with a diagonal wipe. With a mouse, the pointer's height inside the frame
 * scrolls the (tall) screen; on touch it drifts on its own; with reduced motion it stays still.
 */
export default function Console() {
  const { t, reduced } = useLanding();
  const c = t.console;
  const [active, setActive] = useState(0);
  const [prev, setPrev] = useState(null);
  const frame = useRef(null);
  const slide = useRef(null);
  const pos = useRef({ target: 0, now: 0, raf: 0 });
  const [hoverable, setHoverable] = useState(true);

  useEffect(() => {
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const on = () => setHoverable(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const travel = useCallback(() => {
    const f = frame.current;
    const img = f && f.querySelector('img[data-cur]');
    if (!f || !img) return 0;
    return Math.max(0, img.offsetHeight - f.clientHeight);
  }, []);

  // Keep the travel distance in a CSS variable (used by the touch "drift") and reset the scroll on tab change.
  useEffect(() => {
    const set = () => { if (frame.current) frame.current.style.setProperty('--travel', `${travel()}px`); };
    set();
    pos.current.target = 0; pos.current.now = 0;
    if (slide.current) slide.current.style.transform = 'translate3d(0,0,0)';
    window.addEventListener('resize', set);
    return () => window.removeEventListener('resize', set);
  }, [active, travel]);

  const loop = useCallback(() => {
    const st = pos.current;
    st.now += (st.target - st.now) * 0.09;
    if (slide.current) slide.current.style.transform = `translate3d(0,${(-st.now * travel()).toFixed(1)}px,0)`;
    st.raf = Math.abs(st.target - st.now) > 0.001 ? requestAnimationFrame(loop) : 0;
  }, [travel]);

  const onMove = (e) => {
    if (!hoverable || reduced || e.pointerType === 'touch') return;
    const r = frame.current.getBoundingClientRect();
    pos.current.target = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    if (!pos.current.raf) pos.current.raf = requestAnimationFrame(loop);
  };

  useEffect(() => () => cancelAnimationFrame(pos.current.raf), []);

  const choose = (i) => {
    if (i === active) return;
    setPrev(active);
    setActive(i);
    window.setTimeout(() => setPrev(null), 800);
  };

  const onKey = (e) => {
    const n = c.tabs.length;
    const rtl = e.currentTarget.closest('[dir]')?.getAttribute('dir') === 'rtl';
    const next = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (next === undefined && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const i = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (active + next + n) % n;
    choose(i);
    document.getElementById(`ctab-${c.tabs[i].key}`)?.focus();
  };

  const tab = c.tabs[active];
  const drift = !hoverable && !reduced;

  return (
    <section id={c.id} className={s.console} aria-labelledby="console-title">
      <div className={s.wrap}>
        <p className={s.eyebrow}>{c.eyebrow}</p>
        <h2 id="console-title" className={s.h2}>{c.title}</h2>

        <div className={s.tabs} role="tablist" aria-label={c.tabsLabel} onKeyDown={onKey}>
          {c.tabs.map((tb, i) => (
            <button
              key={tb.key}
              id={`ctab-${tb.key}`}
              role="tab"
              type="button"
              className={s.tab}
              aria-selected={i === active}
              aria-controls="console-panel"
              tabIndex={i === active ? 0 : -1}
              onClick={() => choose(i)}
            >
              {tb.label}
            </button>
          ))}
        </div>

        <div className={s.consoleGrid} id="console-panel" role="tabpanel" aria-labelledby={`ctab-${tab.key}`}>
          <div className={s.browser}>
            <div className={s.browserBar} aria-hidden="true"><i /><i /><i /></div>
            <div className={s.browserView} ref={frame} onPointerMove={onMove} data-drift={drift || undefined}>
              <div className={s.slide} ref={slide} data-drift={drift || undefined}>
                {prev !== null && (
                  <img className={s.consoleShot} src={SHOTS[c.tabs[prev].key]} alt="" aria-hidden="true" width="1440" height="1024" />
                )}
                <img
                  key={tab.key}
                  data-cur
                  className={`${s.consoleShot} ${prev !== null ? s.consoleIn : ''}`}
                  src={SHOTS[tab.key]}
                  alt={tab.alt}
                  width="1440"
                  height="1024"
                  onLoad={() => frame.current && frame.current.style.setProperty('--travel', `${travel()}px`)}
                />
              </div>
            </div>
          </div>

          <div className={s.consoleText} key={tab.key}>
            <h3 className={s.h3}>{tab.title}</h3>
            <p className={s.lead}>{tab.body}</p>
            {hoverable && !reduced && <p className={s.hint}>{c.hint}</p>}
          </div>
        </div>

        <div className={s.more}>
          <h3 className={s.moreTitle}>{c.moreTitle}</h3>
          <ul>
            {c.more.map((m) => <li key={m}>{m}</li>)}
          </ul>
          <p className={s.caption}>{c.caption}</p>
        </div>
      </div>
    </section>
  );
}

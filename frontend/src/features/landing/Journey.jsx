'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLanding } from './LandingShell';
import s from './landing.module.css';

const SCREENS = {
  discover: '/landing/m/home.webp',
  book: '/landing/m/tickets.webp',
  enter: '/landing/m/qr.webp',
  follow: '/landing/m/agenda.webp',
  ask: '/landing/m/copilot.webp',
  meet: '/landing/m/community.webp',
};

const clamp = (v) => Math.min(1, Math.max(0, v));

/**
 * The attendee story. The section is tall; a stage sticks to the viewport while you scroll, and the phone swaps its real
 * screen as you pass each step. The rail fills with your scroll position; every step is also a button, so the same
 * journey works with a keyboard and without scrolling.
 */
export default function Journey() {
  const { t, reduced } = useLanding();
  const j = t.journey;
  const track = useRef(null);
  const [p, setP] = useState(0);
  const n = j.steps.length;

  useEffect(() => {
    let raf = 0;
    const calc = () => {
      raf = 0;
      const el = track.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const span = r.height - window.innerHeight;
      setP(span > 0 ? clamp(-r.top / span) : 0);
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(calc); };
    calc();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => { window.removeEventListener('scroll', on); window.removeEventListener('resize', on); if (raf) cancelAnimationFrame(raf); };
  }, []);

  const idx = Math.min(n - 1, Math.floor(p * n));

  // On phones the steps are a horizontal row of chips: keep the active one in view.
  const list = useRef(null);
  useEffect(() => {
    const row = list.current;
    const el = row && row.querySelector('li[data-state="on"]');
    // scroll the chip row only (scrollIntoView would also scroll the whole page)
    if (el && row.scrollWidth > row.clientWidth) row.scrollTo({ left: el.offsetLeft - (row.clientWidth - el.offsetWidth) / 2, behavior: reduced ? 'auto' : 'smooth' });
  }, [idx, reduced]);

  const go = useCallback((i) => {
    const el = track.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const span = el.offsetHeight - window.innerHeight;
    window.scrollTo({ top: top + span * ((i + 0.5) / n), behavior: reduced ? 'auto' : 'smooth' });
  }, [n, reduced]);

  const step = j.steps[idx];

  return (
    <section id={j.id} className={s.journey} ref={track} style={{ '--n': n, '--p': p }} aria-labelledby="journey-title">
      <div className={s.stage}>
        <div className={s.stageHead}>
          <p className={s.eyebrow}>{j.eyebrow}</p>
          <h2 id="journey-title" className={s.h2}>{j.title}</h2>
        </div>

        <div className={s.phoneCol}>
          <div className={s.phone}>
            <div className={s.phoneScreen}>
              {j.steps.map((st, i) => (
                <img
                  key={st.key}
                  className={s.shot}
                  data-pos={i === idx ? 'on' : i < idx ? 'before' : 'after'}
                  src={SCREENS[st.key]}
                  alt={i === idx ? st.alt : ''}
                  aria-hidden={i === idx ? undefined : true}
                  width="390"
                  height="844"
                  draggable="false"
                />
              ))}
              {step.key === 'enter' && !reduced && (
                <>
                  <span className={s.beam} key="beam" aria-hidden="true" />
                  <span className={s.admitted} key="ok" aria-hidden="true">
                    <svg viewBox="0 0 20 20" width="16" height="16"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    {j.admitted}
                  </span>
                </>
              )}
            </div>
          </div>
          <i className={s.phoneBand} aria-hidden="true" />
        </div>

        <div className={s.storyCol}>
          <ol className={s.steps} aria-label={j.stepsLabel} ref={list}>
            {j.steps.map((st, i) => (
              <li key={st.key} data-state={i === idx ? 'on' : i < idx ? 'done' : 'todo'}>
                <button type="button" className={s.stepBtn} onClick={() => go(i)} aria-current={i === idx ? 'step' : undefined}>
                  <span className={s.stepDot} aria-hidden="true" />
                  <span className={s.stepNo} aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                  <span className={s.stepTitle}>{st.title}</span>
                </button>
              </li>
            ))}
          </ol>

          <div className={s.detail} key={step.key}>
            <p className={s.detailBody}>{step.body}</p>
            <ul className={s.facts}>
              {step.facts.map((f) => <li key={f}>{f}</li>)}
            </ul>
          </div>
          <p className={s.hint}>{j.hint}</p>
          <p className={s.caption}>{j.caption}</p>
        </div>
      </div>
    </section>
  );
}

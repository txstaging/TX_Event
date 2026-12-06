'use client';

import { useEffect, useRef, useState } from 'react';
import { useLanding } from './LandingShell';
import s from './landing.module.css';

// The dashboard screenshot is 1183 × 1600. Each area is a rectangle in those pixels: [x, y, width, height].
const IMG = { w: 1183, h: 1600 };
const AREAS = {
  kpis: [243, 142, 913, 375],
  chart: [243, 538, 585, 310],
  scans: [845, 538, 311, 235],
  sessions: [243, 868, 585, 274],
  quick: [845, 868, 311, 382],
  activity: [243, 1270, 913, 296],
  nav: [0, 60, 217, 700],
};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/**
 * The dashboard explorer: pick an area and the real dashboard zooms to it with an orange frame around it.
 * It steps through the areas on its own while it is on screen, until the visitor picks one.
 */
export default function DashboardTour() {
  const { t, reduced } = useLanding();
  const c = t.tour;
  const frame = useRef(null);
  const [active, setActive] = useState(0);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [inView, setInView] = useState(false);
  const [auto, setAuto] = useState(true);
  const section = useRef(null);
  const n = c.items.length;

  useEffect(() => {
    const el = frame.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = section.current;
    if (!el || !('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!auto || !inView || reduced) return undefined;
    const id = window.setInterval(() => setActive((a) => (a + 1) % n), 5200);
    return () => window.clearInterval(id);
  }, [auto, inView, reduced, n]);

  const pick = (i) => { setAuto(false); setActive(i); };

  // Zoom: scale so the area fills ~90% of the frame, then centre it (never showing blank space around the image).
  const [x, y, w, h] = AREAS[c.items[active].key];
  const r = size.w / IMG.w;
  const scale = size.w ? clamp(Math.min(size.w / (w * r), size.h / (h * r)) * 0.9, 1, 2.4) : 1;
  const tx = size.w ? clamp(size.w / 2 - (x + w / 2) * r * scale, size.w - size.w * scale, 0) : 0;
  const ty = size.w ? clamp(size.h / 2 - (y + h / 2) * r * scale, size.h - IMG.h * r * scale, 0) : 0;
  const item = c.items[active];

  return (
    <section id={c.id} className={s.tour} ref={section} aria-labelledby="tour-title">
      <div className={s.wrap}>
        <p className={`${s.eyebrow} ${s.onDark}`}>{c.eyebrow}</p>
        <h2 id="tour-title" className={`${s.h2} ${s.h2Light}`} data-sweep>{c.title}</h2>
        <p className={`${s.lead} ${s.leadLight} ${s.tourLead}`}>{c.lead}</p>

        <div className={s.tourGrid}>
          <ol className={s.tourList} aria-label={c.listLabel}>
            {c.items.map((it, i) => (
              <li key={it.key} data-on={i === active || undefined}>
                <button type="button" className={s.tourBtn} onClick={() => pick(i)} aria-pressed={i === active}>
                  <span className={s.tourNo} aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                  <span className={s.tourLabel}>{it.label}</span>
                </button>
              </li>
            ))}
          </ol>

          <div className={s.tourFrame} ref={frame}>
            <div className={s.tourLayer} style={{ transform: `translate(${tx}px, ${ty}px) scale(${scale})`, '--s': scale }}>
              <img src="/landing/a/dashboard.webp" alt={c.alt} width={IMG.w} height={IMG.h} draggable="false" />
              <i
                className={s.tourBox}
                aria-hidden="true"
                style={{ left: `${(x / IMG.w) * 100}%`, top: `${(y / IMG.h) * 100}%`, width: `${(w / IMG.w) * 100}%`, height: `${(h / IMG.h) * 100}%` }}
              />
            </div>
          </div>

          <div className={s.tourText} key={item.key} aria-live="polite">
            <h3 className={s.tourTitle}>{item.title}</h3>
            <p>{item.body}</p>
          </div>
          <p className={`${s.caption} ${s.captionLight} ${s.tourCap}`}>{c.caption}</p>
        </div>
      </div>
    </section>
  );
}

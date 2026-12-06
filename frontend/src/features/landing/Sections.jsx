'use client';

import { useEffect, useRef, useState } from 'react';
import { useLanding } from './LandingShell';
import s from './landing.module.css';

/** Before / during / after: three cards that wipe in on the logo's diagonal, one after the other. */
export function Lifecycle() {
  const { t } = useLanding();
  const l = t.lifecycle;
  return (
    <section className={s.lifecycle} aria-labelledby="life-title">
      <div className={s.wrap}>
        <p className={s.eyebrow}>{l.eyebrow}</p>
        <h2 id="life-title" className={s.h2} data-sweep>{l.title}</h2>
        <ol className={s.phases}>
          {l.phases.map((p, i) => (
            <li key={p.name} className={s.phase} style={{ '--i': i }} data-sweep>
              <span className={s.phaseBar} aria-hidden="true" />
              <p className={s.phaseNo} aria-hidden="true">{String(i + 1).padStart(2, '0')}</p>
              <h3 className={s.h3}>{p.name}</h3>
              <ul>
                {p.items.map((it) => <li key={it}>{it}</li>)}
              </ul>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// An illustration of the scan log: decisions come in one by one, and a gate device goes offline, queues scans and syncs.
const SCRIPT = [
  { k: 'valid' }, { k: 'valid' }, { k: 'duplicate' }, { k: 'valid' }, { k: 'zone' }, { k: 'valid' }, { k: 'revoked' }, { k: 'valid' }, { k: 'quota' },
];
const TONE = { valid: 'ok', duplicate: 'warn', zone: 'warn', quota: 'warn', revoked: 'bad' };

export function Gate() {
  const { t, reduced } = useLanding();
  const g = t.gate;
  const box = useRef(null);
  const [inView, setInView] = useState(false);
  const [feed, setFeed] = useState([{ id: 0, k: 'valid' }, { id: -1, k: 'valid' }]);
  const [net, setNet] = useState({ state: 'online', queued: 0 });
  const tick = useRef(0);

  useEffect(() => {
    const el = box.current;
    if (!el || !('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!inView || reduced) return undefined;
    const id = window.setInterval(() => {
      tick.current += 1;
      const n = tick.current;
      setFeed((f) => [{ id: n, k: SCRIPT[n % SCRIPT.length].k }, ...f].slice(0, 6));
      // every 12 ticks the device drops, queues three scans, comes back and syncs
      const phase = n % 12;
      if (phase === 4) setNet({ state: 'offline', queued: 1 });
      else if (phase === 5) setNet({ state: 'offline', queued: 2 });
      else if (phase === 6) setNet({ state: 'offline', queued: 3 });
      else if (phase === 8) setNet({ state: 'syncing', queued: 3 });
      else if (phase === 10) setNet({ state: 'online', queued: 0 });
    }, 1500);
    return () => window.clearInterval(id);
  }, [inView, reduced]);

  const stateLabel = { online: g.online, offline: g.offline, syncing: g.syncing }[net.state];

  return (
    <section id={g.id} className={s.gate} aria-labelledby="gate-title">
      <div className={s.wrap}>
        <div className={s.gateGrid}>
          <div>
            <p className={`${s.eyebrow} ${s.onDark}`}>{g.eyebrow}</p>
            <h2 id="gate-title" className={`${s.h2} ${s.h2Light}`} data-sweep>{g.title}</h2>
            <p className={`${s.lead} ${s.leadLight}`}>{g.lead}</p>
            <ul className={s.gateRules}>
              {g.rules.map((r) => <li key={r}>{r}</li>)}
            </ul>
          </div>

          <div className={s.feedPanel} ref={box}>
            <div className={s.feedHead}>
              <span className={s.feedDevice}>{g.device} B-02</span>
              <span className={s.feedState} data-state={net.state}>
                <i aria-hidden="true" />{stateLabel}
                {net.queued > 0 && <b>{net.queued} {g.queued}</b>}
              </span>
            </div>
            <ul className={s.feedList} aria-hidden="true">
              {feed.map((f) => (
                <li key={f.id} className={s.feedItem} data-tone={TONE[f.k]}>
                  <i />
                  <span className={s.feedTicket}>TKT-••••</span>
                  <span className={s.feedLabel}>{g.decisions[f.k]}</span>
                </li>
              ))}
            </ul>
            <p className={s.feedNote}>{g.feedTitle}</p>
          </div>
        </div>

        <div className={s.gateShot}>
          <div className={s.gateShotText}>
            <h3 className={`${s.h3} ${s.h3Light}`}>{g.conflictsTitle}</h3>
            <p>{g.conflictsBody}</p>
          </div>
          <div className={s.browser}>
            <div className={s.browserBar} aria-hidden="true"><i /><i /><i /></div>
            <div className={s.browserView} data-fit tabIndex={0} role="group" aria-label={g.alt}>
              <img src="/landing/a/sync.webp" alt={g.alt} width="1440" height="1024" loading="lazy" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** A text column next to a console screen; with two screens, a pill switch swaps them with a diagonal wipe. */
export function Showcase({ k, tone = 'light', flip = false }) {
  const { t } = useLanding();
  const c = t[k];
  const [i, setI] = useState(0);
  const [prev, setPrev] = useState(null);
  const pick = (n) => {
    if (n === i) return;
    setPrev(i); setI(n);
    window.setTimeout(() => setPrev(null), 800);
  };
  const shot = c.shots[i];
  return (
    <section id={c.id} className={`${s.showcase} ${tone === 'soft' ? s.soft : ''}`} aria-labelledby={`${k}-title`}>
      <div className={`${s.wrap} ${s.showGrid}`} data-flip={flip || undefined}>
        <div className={s.showText}>
          <p className={s.eyebrow}>{c.eyebrow}</p>
          <h2 id={`${k}-title`} className={s.h2} data-sweep>{c.title}</h2>
          <p className={s.lead}>{c.lead}</p>
        </div>
        <ul className={s.showList}>
          {c.bullets.map((b) => <li key={b}>{b}</li>)}
        </ul>
        <div className={s.showVisual}>
          <div className={s.pills} role="group" aria-label={c.title}>
            {c.shots.map((sh, n) => (
              <button key={sh.key} type="button" className={s.pill} aria-pressed={n === i} onClick={() => pick(n)}>{sh.label}</button>
            ))}
          </div>
          <div className={s.browser}>
            <div className={s.browserBar} aria-hidden="true"><i /><i /><i /></div>
            <div className={s.browserView} data-fit tabIndex={0} role="group" aria-label={shot.alt}>
              {prev !== null && <img className={s.fitImg} src={`/landing/a/${c.shots[prev].key}.webp`} alt="" aria-hidden="true" width="1440" height="1024" />}
              <img key={shot.key} className={`${s.fitImg} ${prev !== null ? s.consoleIn : ''}`} src={`/landing/a/${shot.key}.webp`} alt={shot.alt} width="1440" height="1024" loading="lazy" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

'use client';

import { useRef } from 'react';
import { Link } from '@/lib/router';
import LandingShell, { useLanding } from './LandingShell';
import Journey from './Journey';
import Console from './Console';
import DashboardTour from './DashboardTour';
import { Gate, Lifecycle, Showcase } from './Sections';
import { STORE_LINKS } from './config';
import s from './landing.module.css';

function Hero() {
  const { t, reduced } = useLanding();
  const h = t.hero;
  const ref = useRef(null);

  // Pointer parallax: the pointer's offset from the centre (-1..1) drives --mx / --my on the hero.
  const onMove = (e) => {
    if (reduced || e.pointerType !== 'mouse' || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    ref.current.style.setProperty('--mx', (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
    ref.current.style.setProperty('--my', (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
  };
  const onLeave = () => { ref.current?.style.setProperty('--mx', '0'); ref.current?.style.setProperty('--my', '0'); };

  return (
    <section className={s.hero} ref={ref} onPointerMove={onMove} onPointerLeave={onLeave} aria-labelledby="hero-title">
      <div className={s.circuit} aria-hidden="true" />
      <i className={s.heroBandA} aria-hidden="true" />
      <i className={s.heroBandB} aria-hidden="true" />

      <div className={s.heroIn}>
        <div className={s.heroText}>
          <h1 id="hero-title" className={s.h1} data-sweep>
            {h.title[0]}<em>{h.title[1]}</em>
          </h1>
          <p className={s.heroLead} data-sweep>{h.lead}</p>
          <div className={s.ctas}>
            <Link to="/register" className={`${s.btn} ${s.btnPrimary}`}>{h.primary}</Link>
            <Link to="/login" className={`${s.btn} ${s.btnGhost}`}>{h.secondary}</Link>
            <a href="#app" className={s.textLink}>{h.tertiary}<span aria-hidden="true" className={s.arrow}>↓</span></a>
          </div>
          <ul className={s.heroFacts}>
            {h.facts.map((f) => <li key={f}>{f}</li>)}
          </ul>
        </div>

        <div className={s.heroVisual}>
          <div className={s.browser} data-layer="browser">
            <div className={s.browserBar} aria-hidden="true"><i /><i /><i /></div>
            <div className={s.browserView}>
              <img src="/landing/a/dashboard.webp" alt={h.consoleAlt} width="1183" height="1600" fetchPriority="high" />
            </div>
          </div>
          <div className={s.phone} data-layer="phone">
            <div className={s.phoneScreen}>
              <img className={s.scrollShot} src="/landing/m/home-full.webp" alt={h.phoneAlt} width="390" height="2142" fetchPriority="high" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Roles() {
  const { t } = useLanding();
  const r = t.roles;
  return (
    <section className={s.roles} aria-labelledby="roles-title">
      <div className={s.wrap}>
        <h2 id="roles-title" className={s.h2} data-sweep>{r.title}</h2>
        <ul className={s.roleGrid}>
          {r.items.map((it, i) => (
            <li key={it.name} className={s.role} style={{ '--i': i }}>
              <i className={s.roleMark} aria-hidden="true" />
              <p className={s.roleWhere}>{it.where}</p>
              <h3 className={s.h3}>{it.name}</h3>
              <p>{it.text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function StoreButton({ href, name, get, soon }) {
  const inner = (
    <>
      <span className={s.storeGet}>{get}</span>
      <span className={s.storeName}>{name}</span>
      {!href && <span className={s.placeholder}>{soon}</span>}
    </>
  );
  // No link yet: a disabled-looking block, never a dead link.
  return href
    ? <a className={s.store} href={href} rel="noopener">{inner}</a>
    : <div className={s.store} data-empty aria-disabled="true">{inner}</div>;
}

function Start() {
  const { t } = useLanding();
  const st = t.start;
  return (
    <section id={st.id} className={s.start} aria-labelledby="start-title">
      <div className={s.wrap}>
        <h2 id="start-title" className={s.h2} data-sweep>{st.title}</h2>
        <div className={s.startGrid}>
          <div className={`${s.startCard} ${s.startDark}`}>
            <h3 className={s.h3}>{st.attendee.title}</h3>
            <p>{st.attendee.text}</p>
            <div className={s.stores}>
              <StoreButton href={STORE_LINKS.ios} name={st.attendee.ios} get={st.attendee.get} soon={st.attendee.soon} />
              <StoreButton href={STORE_LINKS.android} name={st.attendee.android} get={st.attendee.get} soon={st.attendee.soon} />
            </div>
          </div>
          <div className={`${s.startCard} ${s.startLight}`}>
            <h3 className={s.h3}>{st.organizer.title}</h3>
            <p>{st.organizer.text}</p>
            <div className={s.ctas}>
              <Link to="/register" className={`${s.btn} ${s.btnPrimary}`}>{st.organizer.register}</Link>
              <Link to="/login" className={`${s.btn} ${s.btnOutline}`}>{st.organizer.signIn}</Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function LandingPage() {
  return (
    <LandingShell>
      <Hero />
      <Journey />
      <Console />
      <DashboardTour />
      <Lifecycle />
      <Gate />
      <Showcase k="money" />
      <Showcase k="ai" tone="soft" flip />
      <Showcase k="trust" />
      <Roles />
      <Start />
    </LandingShell>
  );
}

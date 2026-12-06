'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link } from '@/lib/router';
import { useSession } from '@/app/session';
import { COPY } from './copy';
import { CONTACT_EMAIL, LANG_KEY } from './config';
import s from './landing.module.css';

const Ctx = createContext({ lang: 'ar', t: COPY.ar });
export const useLanding = () => useContext(Ctx);

/** Reads the browser's "reduce motion" setting (and follows it live). */
export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

function readLang() {
  try {
    const saved = window.localStorage.getItem(LANG_KEY);
    if (saved === 'ar' || saved === 'en') return saved;
  } catch { /* storage blocked: fall through */ }
  return (navigator.language || 'ar').toLowerCase().startsWith('en') ? 'en' : 'ar';
}

/**
 * Page chrome shared by the landing and the register page: language state, the nav, the footer and the diagonal
 * "X" wipe that plays when the language changes (the page swaps language while the band covers the screen).
 */
export default function LandingShell({ children }) {
  const [lang, setLang] = useState('ar');
  const [wipe, setWipe] = useState(0);
  const busy = useRef(false);
  const rootRef = useRef(null);
  const reduced = useReducedMotion();
  const { user, ready } = useSession();
  const signedIn = ready && Boolean(user && user.email);
  const t = COPY[lang];

  useEffect(() => { setLang(readLang()); }, []);

  const choose = useCallback((next) => {
    setLang(next);
    try { window.localStorage.setItem(LANG_KEY, next); } catch { /* ignore */ }
  }, []);

  const switchLang = useCallback(() => {
    if (busy.current) return;
    const next = lang === 'ar' ? 'en' : 'ar';
    if (reduced) return choose(next);
    busy.current = true;
    setWipe((n) => n + 1);
    window.setTimeout(() => choose(next), 560); // while the band covers the screen
    window.setTimeout(() => { busy.current = false; }, 1150);
  }, [lang, reduced, choose]);

  // Nav gets a hairline once the page has scrolled.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  // Headings and lead paragraphs carry data-sweep; they get data-in (a diagonal reveal) when they enter the viewport.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const items = root.querySelectorAll('[data-sweep]');
    if (!('IntersectionObserver' in window)) { items.forEach((el) => el.setAttribute('data-in', '')); return undefined; }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => { if (en.isIntersecting) { en.target.setAttribute('data-in', ''); io.unobserve(en.target); } });
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.15 });
    items.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  const dir = lang === 'ar' ? 'rtl' : 'ltr';

  return (
    <Ctx.Provider value={{ lang, t, dir, reduced }}>
      <div className={s.root} lang={lang} dir={dir} ref={rootRef}>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Readex+Pro:wght@400;700&display=swap" />
        <a className={s.skip} href="#main">{lang === 'ar' ? 'تخطَّ إلى المحتوى' : 'Skip to content'}</a>

        <header className={s.nav} data-scrolled={scrolled || undefined}>
          <div className={s.navIn}>
            <Link to="/" className={s.brandLink} aria-label={t.nav.home}>
              <img src="/landing/logo-white.png" alt="TX EVENTS" width="63" height="46" />
            </Link>
            <nav className={s.navLinks} aria-label={t.nav.menu}>
              <a href="/#app">{t.nav.app}</a>
              <a href="/#console">{t.nav.console}</a>
              <a href="/#start">{t.nav.start}</a>
            </nav>
            <div className={s.navEnd}>
              <button type="button" className={s.langBtn} onClick={switchLang} aria-label={t.switchLabel} lang={lang === 'ar' ? 'en' : 'ar'}>
                <span aria-hidden="true">{t.switchText}</span>
              </button>
              {signedIn ? (
                <Link to="/dashboard" className={`${s.btn} ${s.btnPrimary} ${s.btnSm}`}>{t.nav.dashboard}</Link>
              ) : (
                <>
                  <Link to="/login" className={`${s.btn} ${s.btnGhost} ${s.btnSm}`}>{t.nav.signIn}</Link>
                  <Link to="/register" className={`${s.btn} ${s.btnPrimary} ${s.btnSm} ${s.hideSm}`}>{t.nav.register}</Link>
                </>
              )}
            </div>
          </div>
        </header>

        <main id="main">{children}</main>

        <footer className={s.footer}>
          <div className={s.footerIn}>
            <img src="/landing/logo-white.png" alt="TX EVENTS" width="72" height="53" />
            <p className={s.footerCopy}>{t.footer.copy}</p>
            <p className={s.footerContact}>
              {t.footer.contact}:{' '}
              {CONTACT_EMAIL ? <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> : <span className={s.placeholder}>{t.footer.placeholder}</span>}
            </p>
            <a className={s.toTop} href="#main">{t.footer.up}</a>
          </div>
        </footer>

        {wipe > 0 && (
          <div className={s.wipe} key={wipe} aria-hidden="true">
            <i className={s.wipeA} />
            <i className={s.wipeB} />
          </div>
        )}
      </div>
    </Ctx.Provider>
  );
}

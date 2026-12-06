'use client';

import { useState } from 'react';
import { Link } from '@/lib/router';
import LandingShell, { useLanding } from './LandingShell';
import { CONTACT_EMAIL } from './config';
import s from './landing.module.css';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * "Register your organization". The platform has no self-service sign-up: a platform admin creates the organization and
 * the owner account, and the owner receives a welcome e-mail. So this page is honest about that and prepares the request
 * e-mail instead of pretending to create an account.
 */
function Form() {
  const { t, lang } = useLanding();
  const r = t.register;
  const [v, setV] = useState({ name: '', org: '', email: '', note: '' });
  const [err, setErr] = useState({});
  const set = (k) => (e) => setV((p) => ({ ...p, [k]: e.target.value }));

  const submit = (e) => {
    e.preventDefault();
    const next = {};
    if (!v.name.trim()) next.name = r.form.errName;
    if (!v.org.trim()) next.org = r.form.errOrg;
    if (!EMAIL_RE.test(v.email.trim())) next.email = r.form.errEmail;
    setErr(next);
    if (Object.keys(next).length || !CONTACT_EMAIL) return;
    const body = [r.bodyLead, '', `${r.lines.name}: ${v.name.trim()}`, `${r.lines.org}: ${v.org.trim()}`, `${r.lines.email}: ${v.email.trim()}`, v.note.trim() ? `${r.lines.note}: ${v.note.trim()}` : ''].filter((x) => x !== '').join('\n');
    window.location.href = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(r.subject)}&body=${encodeURIComponent(body)}`;
  };

  const field = (k, label, props = {}) => (
    <div className={s.field}>
      <label htmlFor={`rg-${k}`}>{label}</label>
      {props.area
        ? <textarea id={`rg-${k}`} rows="3" value={v[k]} onChange={set(k)} placeholder={props.ph} />
        : <input id={`rg-${k}`} type={props.type || 'text'} value={v[k]} onChange={set(k)} aria-invalid={err[k] ? 'true' : undefined} aria-describedby={err[k] ? `rg-${k}-e` : undefined} autoComplete={props.ac} dir={props.type === 'email' ? 'ltr' : undefined} />}
      {err[k] && <p className={s.fieldErr} id={`rg-${k}-e`} role="alert">{err[k]}</p>}
    </div>
  );

  return (
    <form className={s.form} onSubmit={submit} noValidate lang={lang}>
      {!CONTACT_EMAIL && <p className={s.notice} role="status">{r.missing}</p>}
      {field('name', r.form.name, { ac: 'name' })}
      {field('org', r.form.org, { ac: 'organization' })}
      {field('email', r.form.email, { type: 'email', ac: 'email' })}
      {field('note', r.form.note, { area: true, ph: r.form.notePh })}
      <button type="submit" className={`${s.btn} ${s.btnPrimary}`} disabled={!CONTACT_EMAIL}>{r.form.send}</button>
    </form>
  );
}

function Body() {
  const { t } = useLanding();
  const r = t.register;
  return (
    <section className={s.register}>
      <i className={s.registerBand} aria-hidden="true" />
      <div className={s.registerIn}>
        <div className={s.registerText}>
          <h1 className={s.h1Light}>{r.title}</h1>
          <p className={s.heroLead}>{r.lead}</p>
          <h2 className={s.h3}>{r.stepsTitle}</h2>
          <ol className={s.regSteps}>
            {r.steps.map((x) => <li key={x}>{x}</li>)}
          </ol>
          <p className={s.regHave}>{r.have} <Link to="/login">{t.nav.signIn}</Link></p>
          <Link to="/" className={s.textLinkDark}>{r.back}</Link>
        </div>
        <div className={s.registerCard}>
          <Form />
        </div>
      </div>
    </section>
  );
}

export default function RequestAccessPage() {
  return <LandingShell><Body /></LandingShell>;
}

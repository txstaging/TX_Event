'use client';

import { Link } from '@/lib/router';
import s from './PageHeader.module.css';

/** Title row used by every screen: optional breadcrumb, title, subtitle, and an actions slot (buttons). */
export default function PageHeader({ title, subtitle, breadcrumb = [], actions, children }) {
  return (
    <div className={s.wrap}>
      {breadcrumb.length > 0 && (
        <nav className={s.crumbs} aria-label="Breadcrumb">
          {breadcrumb.map((b, i) => (
            <span key={i}>{b.to ? <Link to={b.to}>{b.label}</Link> : b.label}{i < breadcrumb.length - 1 && <i> / </i>}</span>
          ))}
        </nav>
      )}
      <div className={s.row}>
        <div className={s.titles}>
          <h1 className={s.title}>{title}</h1>
          {subtitle && <p className={s.sub}>{subtitle}</p>}
        </div>
        {actions && <div className={s.actions}>{actions}</div>}
      </div>
      {children}
    </div>
  );
}

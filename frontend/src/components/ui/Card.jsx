'use client';

import { cn } from '@/lib/cn';
import s from './Card.module.css';

export default function Card({ title, subtitle, action, children, padded = true, className, ...rest }) {
  return (
    <section className={cn(s.card, className)} {...rest}>
      {(title || action) && (
        <header className={s.head}>
          <div className={s.titles}>
            {title && <h3 className={s.title}>{title}</h3>}
            {subtitle && <p className={s.sub}>{subtitle}</p>}
          </div>
          {action && <div className={s.action}>{action}</div>}
        </header>
      )}
      <div className={padded ? s.body : undefined}>{children}</div>
    </section>
  );
}

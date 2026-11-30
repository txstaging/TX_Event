'use client';

import { cn } from '@/lib/cn';
import Icon from './Icon';
import s from './Banner.module.css';

/** Inline message. tone: info | success | warning | error. `action` is an optional node. */
export default function Banner({ tone = 'info', icon, title, children, action, className }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn(s.banner, s[tone], className)}>
      <Icon name={icon || (tone === 'error' || tone === 'warning' ? 'shield' : 'spark')} size={18} />
      <div className={s.text}>{title && <b>{title}</b>}{children && <p>{children}</p>}</div>
      {action}
    </div>
  );
}

export function ProgressBar({ value, max = 100, tone = 'lime', label }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return <div className={s.track} role="progressbar" aria-valuenow={value} aria-valuemax={max} aria-label={label}><i className={cn(s.bar, s[`bar-${tone}`])} style={{ width: `${pct}%` }} /></div>;
}

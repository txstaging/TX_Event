'use client';

import { cn } from '@/lib/cn';
import Icon from './Icon';
import s from './StatCard.module.css';

/**
 * KPI tile (Dashboard, Check-in, Reports). `icon` + `tint` (lime|teal|navy|purple|warning) draw the coloured icon tile.
 * delta: { text, tone: 'up'|'down'|'flat'|'warn' } renders the small pill next to the value.
 */
export default function StatCard({ label, value, delta, hint, icon, tint = 'navy', className, children }) {
  return (
    <div className={cn(s.card, className)}>
      <div className={s.top}>
        {icon && <span className={cn(s.tile, s[`t-${tint}`])}><Icon name={icon} size={18} /></span>}
        <p className={s.label}>{label}</p>
      </div>
      <p className={s.valueRow}>
        <span className={s.value}>{value}</span>
        {delta && <b className={cn(s.delta, s[delta.tone || 'flat'])}>{delta.text}</b>}
      </p>
      {hint && <p className={s.hint}>{hint}</p>}
      {children}
    </div>
  );
}

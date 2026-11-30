'use client';

import { cn } from '@/lib/cn';
import s from './Tabs.module.css';

/** Underlined tabs. items: [{ value, label, count? }] — controlled via value/onChange. */
export function Tabs({ items, value, onChange, className }) {
  return (
    <div role="tablist" className={cn(s.tabs, className)}>
      {items.map((t) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} className={cn(s.tab, value === t.value && s.active)} onClick={() => onChange(t.value)}>
          {t.label}{t.count != null && <span className={s.count}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Pill-style single choice (filters, day switchers). items: strings or { value, label }. */
export function Segmented({ items, value, onChange, className }) {
  return (
    <div role="group" className={cn(s.seg, className)}>
      {items.map((t) => {
        const it = typeof t === 'string' ? { value: t, label: t } : t;
        return <button key={it.value} aria-pressed={value === it.value} className={cn(s.segBtn, value === it.value && s.segOn)} onClick={() => onChange(it.value)}>{it.label}</button>;
      })}
    </div>
  );
}

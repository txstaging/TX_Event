'use client';

import { cn } from '@/lib/cn';
import s from './Choice.module.css';

export function Checkbox({ label, className, ...rest }) {
  return <label className={cn(s.choice, className)}><input type="checkbox" className={s.box} {...rest} />{label && <span>{label}</span>}</label>;
}
export function Radio({ label, className, ...rest }) {
  return <label className={cn(s.choice, className)}><input type="radio" className={cn(s.box, s.radio)} {...rest} />{label && <span>{label}</span>}</label>;
}
export function Toggle({ label, checked, onChange, disabled, className }) {
  return (
    <label className={cn(s.choice, className)}>
      <input type="checkbox" role="switch" className={s.sw} checked={!!checked} onChange={(e) => onChange?.(e.target.checked)} disabled={disabled} />
      {label && <span>{label}</span>}
    </label>
  );
}

'use client';

import { useId } from 'react';
import { cn } from '@/lib/cn';
import s from './Field.module.css';

/** Label + control + hint/error. Pass a render function to get the generated id & aria props. */
export function Field({ label, hint, error, required, className, children }) {
  const id = useId();
  const props = { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': error || hint ? `${id}-msg` : undefined };
  return (
    <div className={cn(s.field, className)}>
      {label && <label className={s.label} htmlFor={id}>{label}{required && <b aria-hidden> *</b>}</label>}
      {typeof children === 'function' ? children(props) : children}
      {(error || hint) && <p id={`${id}-msg`} className={cn(s.msg, error && s.err)}>{error || hint}</p>}
    </div>
  );
}

export function Input({ invalid, className, ...rest }) {
  return <input className={cn(s.control, invalid && s.invalid, className)} {...rest} />;
}
export function Textarea({ invalid, className, rows = 4, ...rest }) {
  return <textarea rows={rows} className={cn(s.control, s.area, invalid && s.invalid, className)} {...rest} />;
}
export function Select({ invalid, className, options = [], placeholder, children, ...rest }) {
  return (
    <select className={cn(s.control, s.select, invalid && s.invalid, className)} {...rest}>
      {placeholder && <option value="">{placeholder}</option>}
      {options.map((o) => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
      {children}
    </select>
  );
}

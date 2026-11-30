'use client';

import Icon from './Icon';
import { cn } from '@/lib/cn';
import s from './SearchInput.module.css';

export default function SearchInput({ value, onChange, placeholder = 'Search…', className, shortcut, ...rest }) {
  return (
    <label className={cn(s.wrap, className)}>
      <Icon name="search" size={16} className={s.icon} />
      <input className={s.input} type="search" value={value} onChange={(e) => onChange?.(e.target.value)} placeholder={placeholder} {...rest} />
      {shortcut && <kbd className={s.kbd}>{shortcut}</kbd>}
    </label>
  );
}

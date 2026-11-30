'use client';

import { Link } from '@/lib/router';
import { cn } from '@/lib/cn';
import Icon from './Icon';
import s from './Button.module.css';

/** variant: primary | secondary | ghost | danger | dark — size: md (40) | sm (32). Renders <Link> when `to` is given. */
export default function Button({ variant = 'secondary', size = 'md', icon, iconEnd, to, children, className, loading, disabled, type = 'button', ...rest }) {
  const cls = cn(s.btn, s[variant], s[size], className);
  const content = (
    <>
      {icon && <Icon name={icon} size={16} />}
      {children && <span>{children}</span>}
      {iconEnd && <Icon name={iconEnd} size={16} />}
    </>
  );
  if (to && !disabled) return <Link to={to} className={cls} {...rest}>{content}</Link>;
  return <button type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>{content}</button>;
}

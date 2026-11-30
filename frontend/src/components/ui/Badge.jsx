'use client';

import { cn } from '@/lib/cn';
import s from './Badge.module.css';

/** tone: success | error | warning | info | neutral | navy | purple — a coloured pill (status, counts, tags). */
export default function Badge({ tone = 'neutral', dot, children, className, ...rest }) {
  return (
    <span className={cn(s.badge, s[tone], className)} {...rest}>
      {dot && <i className={s.dot} />}
      {children}
    </span>
  );
}

/** Event lifecycle status → tone (PL-006): Draft · Published · Open · Closed · Archived. */
export const EVENT_STATUS_TONE = { Draft: 'neutral', Published: 'info', Open: 'success', Closed: 'warning', Archived: 'navy' };
export function EventStatusBadge({ status }) {
  return <Badge tone={EVENT_STATUS_TONE[status] || 'neutral'} dot>{status}</Badge>;
}

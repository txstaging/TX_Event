'use client';

import { useNavigate } from '@/lib/router';
import { Badge, Icon, Tabs } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { useAsync } from '@/lib/hooks';
import { attendeesApi } from '../api';
import s from './parts.module.css';

const TONE = { Active: 'success', 'Checked in': 'blue', Pending: 'warning', Refunded: 'neutral', Revoked: 'error', Expired: 'neutral', 'No ticket': 'neutral', Archived: 'neutral', Published: 'blue', Draft: 'neutral', Granted: 'success', 'Not granted': 'neutral', 'Purpose set': 'success', 'Purpose missing': 'error' };
const ICON = { Published: 'eye', Draft: 'pencil' };

/** Coloured status pill (ticket / form / consent states). */
export function StatusBadge({ status, className }) {
  const tone = TONE[status] || 'neutral';
  const icon = ICON[status];
  return (
    <Badge tone={tone === 'blue' ? 'neutral' : tone} dot={!icon} className={cn(tone === 'blue' && s.blue, className)}>
      {icon && <Icon name={icon} size={13} />}
      {status}
    </Badge>
  );
}

/** Attendees | Registration forms switch shown on RG-01 / AT-01. */
export function SectionTabs({ active }) {
  const nav = useNavigate();
  const { data: total } = useAsync(() => attendeesApi.count().catch(() => null), []);
  return (
    <Tabs
      value={active}
      onChange={(v) => nav(v === 'forms' ? '/registration/forms' : '/attendees')}
      items={[{ value: 'attendees', label: 'Attendees', count: total == null ? undefined : formatNumber(total) }, { value: 'forms', label: 'Registration forms' }]}
    />
  );
}

/** Numbered pager: ‹ 1 2 3 … N › */
export function Pager({ page, pages, onChange }) {
  const nums = pages <= 5
    ? Array.from({ length: pages }, (_, i) => i + 1)
    : [...new Set([1, 2, 3, page > 3 && page < pages ? page : null, '…', pages].filter(Boolean))];
  return (
    <nav className={s.pager} aria-label="Pagination">
      <button className={s.pg} disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label="Previous page"><Icon name="chevron-left" size={16} /></button>
      {nums.map((n, i) => (n === '…'
        ? <span key={`e${i}`} className={cn(s.pg, s.gap)}>…</span>
        : <button key={n} className={cn(s.pg, n === page && s.on)} aria-current={n === page ? 'page' : undefined} onClick={() => onChange(n)}>{n}</button>))}
      <button className={s.pg} disabled={page >= pages} onClick={() => onChange(page + 1)} aria-label="Next page"><Icon name="chevron-right" size={16} /></button>
    </nav>
  );
}

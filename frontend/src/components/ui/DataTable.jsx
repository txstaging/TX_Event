'use client';

import { cn } from '@/lib/cn';
import Skeleton from './Skeleton';
import EmptyState from './EmptyState';
import s from './DataTable.module.css';

/**
 * Responsive table. columns: [{ key, header, render?(row), align?, width?, hideBelow? ('md'|'sm'), primary? }]
 * - Wide tables scroll horizontally inside the card (never the page).
 * - Below 640px the table turns into stacked cards (each cell gets its column header as a label).
 * - loading → skeleton rows · empty → <EmptyState/> · onRowClick makes rows interactive.
 */
export default function DataTable({ columns, rows = [], rowKey = 'id', loading, empty, onRowClick, selectedKey, className, stackOnMobile = true, caption }) {
  const key = (r, i) => (typeof rowKey === 'function' ? rowKey(r) : r[rowKey] ?? i);
  return (
    <div className={cn(s.wrap, stackOnMobile && s.stack, className)}>
      <table className={s.table}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>{columns.map((c) => <th key={c.key} style={{ width: c.width, textAlign: c.align }} className={cn(c.hideBelow && s[`hide-${c.hideBelow}`])}>{c.header}</th>)}</tr>
        </thead>
        <tbody>
          {loading && Array.from({ length: 6 }).map((_, i) => (
            <tr key={`sk${i}`}>{columns.map((c) => <td key={c.key}><Skeleton height={14} width={c.align === 'right' ? 50 : '70%'} /></td>)}</tr>
          ))}
          {!loading && rows.map((r, i) => (
            <tr key={key(r, i)} className={cn(onRowClick && s.click, selectedKey != null && selectedKey === key(r, i) && s.selected)}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={onRowClick ? (e) => e.key === 'Enter' && onRowClick(r) : undefined}>
              {columns.map((c) => (
                <td key={c.key} data-label={typeof c.header === 'string' ? c.header : c.key} style={{ textAlign: c.align }} className={cn(c.primary && s.primary, c.hideBelow && s[`hide-${c.hideBelow}`])}>
                  {c.render ? c.render(r) : r[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!loading && rows.length === 0 && (empty ?? <EmptyState title="Nothing here yet" />)}
    </div>
  );
}

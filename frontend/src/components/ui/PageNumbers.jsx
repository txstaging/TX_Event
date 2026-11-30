'use client';

import { cn } from '@/lib/cn';
import Icon from './Icon';
import s from './PageNumbers.module.css';

/** Compact page list: [1, 2, 3, '…', 25]. */
function pageList(page, pages) {
  if (pages <= 5) return Array.from({ length: pages }, (_, i) => i + 1);
  const set = new Set([1, 2, 3, pages, page]);
  const list = [...set].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);
  return list.flatMap((p, i) => (i > 0 && p - list[i - 1] > 1 ? ['…', p] : [p]));
}

/** Table footer: "Showing 1–5 of 31" + prev / numbered pages / next (Figma pagination bar). */
export default function PageNumbers({ page, pageSize, total, onChange, className }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav className={cn(s.bar, className)} aria-label="Pagination">
      <span className={s.info}>Showing {from}–{to} of {total.toLocaleString('en')}</span>
      <div className={s.btns}>
        <button type="button" className={s.btn} aria-label="Previous page" disabled={page <= 1} onClick={() => onChange(page - 1)}><Icon name="chevron-left" size={16} /></button>
        {pageList(page, pages).map((p, i) => (p === '…'
          ? <span key={`g${i}`} className={cn(s.btn, s.gap)} aria-hidden>…</span>
          : <button type="button" key={p} className={cn(s.btn, p === page && s.on)} aria-current={p === page ? 'page' : undefined} onClick={() => onChange(p)}>{p}</button>))}
        <button type="button" className={s.btn} aria-label="Next page" disabled={page >= pages} onClick={() => onChange(page + 1)}><Icon name="chevron-right" size={16} /></button>
      </div>
    </nav>
  );
}

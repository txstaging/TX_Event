'use client';

import { Link } from '@/lib/router';
import { Badge } from '@/components/ui';
import { cn } from '@/lib/cn';
import { GRID_END as DEFAULT_END, GRID_START as DEFAULT_START, toMin } from '../mock';
import s from './AgendaGrid.module.css';

const HOUR = 76; // px per hour (AG-01)
/** Visible hour range: the default working window, widened to fit the day's sessions. */
function rangeOf(sessions) {
  const start = Math.min(DEFAULT_START, ...sessions.map((x) => Math.floor(toMin(x.start) / 60) * 60));
  const end = Math.max(DEFAULT_END, ...sessions.map((x) => Math.ceil(toMin(x.end) / 60) * 60));
  return { start, end: Math.min(end, 24 * 60) };
}

/** Assign side-by-side lanes to overlapping sessions of one room. */
function layout(list) {
  const sorted = [...list].sort((a, b) => toMin(a.start) - toMin(b.start));
  const out = [];
  let cluster = [];
  let clusterEnd = -1;
  const flush = () => {
    const lanes = [];
    cluster.forEach((x) => {
      let l = lanes.findIndex((end) => end <= toMin(x.start));
      if (l < 0) { l = lanes.length; lanes.push(0); }
      lanes[l] = toMin(x.end);
      x.lane = l;
    });
    cluster.forEach((x) => out.push({ ...x, lanes: lanes.length }));
    cluster = [];
  };
  sorted.forEach((x) => {
    if (cluster.length && toMin(x.start) >= clusterEnd) flush();
    cluster.push({ ...x });
    clusterEnd = Math.max(clusterEnd, toMin(x.end));
  });
  if (cluster.length) flush();
  return out;
}

/** Day × room grid. Scrolls inside its container; the time column and room headers are sticky. */
export default function AgendaGrid({ rooms, sessions }) {
  const { start: GRID_START, end: GRID_END } = rangeOf(sessions);
  const hours = Array.from({ length: (GRID_END - GRID_START) / 60 + 1 }, (_, i) => GRID_START / 60 + i);
  const top = (t) => ((toMin(t) - GRID_START) / 60) * HOUR;
  const height = (GRID_END - GRID_START) / 60 * HOUR;
  return (
    <div className={s.scroller} tabIndex={0} role="region" aria-label="Agenda grid (scrolls)">
      <div className={s.grid} style={{ '--rooms': rooms.length }}>
        <div className={cn(s.corner, s.headCell)} />
        {rooms.map((r) => <div key={r.id} className={cn(s.head, s.headCell)}>{r.name}{r.track && ` · ${r.track}`}</div>)}

        <div className={s.times} style={{ height }}>
          {hours.map((h) => <span key={h} style={{ top: (h - GRID_START / 60) * HOUR }}>{String(h).padStart(2, '0')}:00</span>)}
        </div>
        {rooms.map((r) => (
          <div key={r.id} className={s.col} style={{ height }}>
            {hours.map((h) => <i key={h} className={s.line} style={{ top: (h - GRID_START / 60) * HOUR }} />)}
            {layout(sessions.filter((x) => x.roomId === r.id)).map((x) => {
              const overlap = x.conflicts.length > 0;
              const narrow = x.lanes > 1;
              return (
                <Link key={x.id} to={`/agenda/sessions/${x.id}`}
                  className={cn(s.session, narrow && s.narrow, x.status === 'Draft' && s.draft, overlap && s.overlap)}
                  style={{ top: top(x.start) + 2, height: (toMin(x.end) - toMin(x.start)) / 60 * HOUR - 3, left: `calc(${(x.lane / x.lanes) * 100}% + 3px)`, width: `calc(${100 / x.lanes}% - ${narrow ? 4 : 6}px)` }}>
                  <b>{x.title}</b>
                  {!narrow && <span>{x.start}–{x.end} · {x.type}{x.note && x.note !== x.type ? ` · ${x.note}` : ''}</span>}
                  {narrow && !overlap && <span className={s.tiny}>{x.start}–{x.end}</span>}
                  {overlap && <Badge tone="error" className={s.flag}>Overlap</Badge>}
                </Link>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

export function GridLegend() {
  return (
    <div className={s.legend}>
      <span><i className={s.swPub} />Published</span>
      <span><i className={s.swDraft} />Draft (dashed)</span>
      <span><i className={s.swOver} />Room/time overlap — blocks publishing (UAT-04)</span>
      <span className={s.hint}>Drag to reschedule — proposed</span>
    </div>
  );
}

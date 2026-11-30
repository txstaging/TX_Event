'use client';

import { Link } from '@/lib/router';
import { Badge, EmptyState } from '@/components/ui';
import { cn } from '@/lib/cn';
import { toMin } from '../mock';
import s from './DayList.module.css';

/** Small-screen alternative to the day × room grid: the day's sessions as a time-ordered list. */
export default function DayList({ rooms, sessions }) {
  if (!sessions.length) return <EmptyState title="No sessions match" text="Try another day or clear the filters." />;
  const room = (id) => rooms.find((r) => r.id === id);
  return (
    <ul className={s.list}>
      {[...sessions].sort((a, b) => toMin(a.start) - toMin(b.start)).map((x) => {
        const overlap = x.conflicts.length > 0;
        const r = room(x.roomId);
        return (
          <li key={x.id}>
            <Link to={`/agenda/sessions/${x.id}`} className={cn(s.item, x.status === 'Draft' && s.draft, overlap && s.overlap)}>
              <span className={s.time}>{x.start}<small>{x.end}</small></span>
              <span className={s.body}>
                <b>{x.title}</b>
                <span>{r ? `${r.name}${r.track ? ` · ${r.track}` : ''}` : '—'} · {x.type}</span>
              </span>
              {overlap ? <Badge tone="error">Overlap</Badge> : x.status === 'Draft' && <Badge>Draft</Badge>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

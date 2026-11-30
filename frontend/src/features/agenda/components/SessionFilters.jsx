'use client';

import { Button, Select, SearchInput } from '@/components/ui';
import s from './SessionFilters.module.css';

export const EMPTY_FILTERS = { q: '', track: '', type: '', access: '', status: '' };

export const statusOf = (x) => (x.conflicts?.length ? 'Overlap' : x.status);

export function applyFilters(sessions, f) {
  const q = f.q.trim().toLowerCase();
  return sessions.filter((x) => (!q || x.title.toLowerCase().includes(q) || (x.speakerNames || x.speakers).toLowerCase().includes(q))
    && (!f.track || x.track === f.track) && (!f.type || x.type === f.type) && (!f.access || x.access === f.access)
    && (!f.status || statusOf(x) === f.status));
}

/** Toolbar shared by the grid and the list: search + dropdown filters + reset. `fields` picks which dropdowns to show. */
export default function SessionFilters({ value, onChange, tracks = [], types = [], accesses = [], fields = ['track', 'type', 'status'] }) {
  const set = (k) => (e) => onChange({ ...value, [k]: e.target.value });
  const dirty = Object.keys(EMPTY_FILTERS).some((k) => value[k]);
  return (
    <div className={s.bar}>
      <SearchInput className={s.search} value={value.q} onChange={(q) => onChange({ ...value, q })} placeholder="Search sessions or speakers…" aria-label="Search sessions or speakers" />
      {fields.includes('track') && <Select className={s.sel} aria-label="Track" value={value.track} onChange={set('track')} placeholder="Track: All" options={tracks.map((t) => t.name)} />}
      {fields.includes('type') && <Select className={s.sel} aria-label="Type" value={value.type} onChange={set('type')} placeholder="Type: All" options={types.map((t) => t.name)} />}
      {fields.includes('access') && <Select className={s.sel} aria-label="Access" value={value.access} onChange={set('access')} placeholder="Access: All passes" options={accesses} />}
      {fields.includes('status') && <Select className={s.sel} aria-label="Status" value={value.status} onChange={set('status')} placeholder="Status: All" options={['Published', 'Draft', 'Overlap', 'Cancelled']} />}
      <span className={s.spacer} />
      <Button disabled={!dirty} onClick={() => onChange(EMPTY_FILTERS)}>Reset</Button>
    </div>
  );
}

'use client';

import { useAsync } from '@/lib/hooks';
import { Avatar, Card, Select } from '@/components/ui';
import { agendaApi } from '../api';
import s from './SpeakersCard.module.css';

/** Speakers & mentors table of the session editor (published profiles only, EV-002). */
export default function SpeakersCard({ speakers, onChange, error }) {
  const { data: pool } = useAsync(() => agendaApi.speakerOptions(), []);
  const free = (pool || []).filter((p) => !speakers.some((x) => x.speakerId === p.speakerId));
  const add = (e) => {
    const p = (pool || []).find((x) => x.speakerId === e.target.value);
    if (p) onChange([...speakers, { speakerId: p.speakerId, role: 'speaker', name: p.name, roleLabel: p.roleLabel, sub: p.sub }]);
  };
  return (
    <Card title="Speakers & mentors" subtitle={error || 'Only published speaker profiles (EV-002)'}
      action={<Select aria-label="Add speaker" value="" onChange={add} placeholder={pool && !free.length ? 'No more speakers' : 'Add speaker…'} disabled={!free.length}
        options={free.map((p) => ({ value: p.speakerId, label: `${p.name} · ${p.roleLabel}` }))} />}>
      {speakers.length === 0 ? <p className={s.empty}>No speakers assigned yet.</p> : (
        <ul className={s.list}>
          {speakers.map((sp, i) => (
            <li key={`${sp.speakerId}${i}`}>
              <Avatar name={sp.name.split(' ').map((p) => p[0]).join('').slice(0, 2)} size={32} />
              <b>{sp.name}</b>
              <span className={s.role}>{sp.sub ? `${sp.roleLabel} · ${sp.sub}` : sp.roleLabel}</span>
              <button type="button" className={s.rm} onClick={() => onChange(speakers.filter((_, k) => k !== i))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

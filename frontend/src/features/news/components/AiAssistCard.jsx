'use client';

import { Card, Icon } from '@/components/ui';
import s from './AiAssistCard.module.css';

const TILES = [
  { key: 'excerpt', icon: 'spark', title: 'Draft an excerpt', text: 'Suggested short excerpt from the item text — review before publishing' },
  { key: 'arabic', icon: 'globe', title: 'Translate to Arabic', text: 'Suggested Arabic headline and excerpt' },
];

/** AI draft assist (NH-008): suggestions stay separate until the editor inserts them. */
export default function AiAssistCard({ onInsert, busy }) {
  return (
    <Card title="AI draft assist" subtitle="Suggestions stay separate until inserted (NH-008)">
      <div className={s.tiles}>
        {TILES.map((t) => (
          <div key={t.key} className={s.tile}>
            <span className={s.ico}><Icon name={t.icon} size={18} /></span>
            <p className={s.title}>{t.title}</p>
            <p className={s.text}>{t.text}</p>
            <button type="button" className={s.insert} disabled={busy} onClick={() => onInsert(t.key)}>{busy === t.key ? 'Working…' : <>Insert <span aria-hidden>→</span></>}</button>
          </div>
        ))}
      </div>
    </Card>
  );
}

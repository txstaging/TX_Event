'use client';

import { Card, Icon } from '@/components/ui';
import s from './Checklist.module.css';

/** "Before publishing" (NH-009). items: [{ label, ok }] */
export default function Checklist({ items }) {
  return (
    <Card title="Before publishing" subtitle="NH-009">
      <ul className={s.list}>
        {items.map((it) => (
          <li key={it.label} className={it.ok ? s.ok : s.bad}>
            <Icon name={it.ok ? 'check' : 'x'} size={16} title={it.ok ? 'Done' : 'Missing'} />
            <span>{it.label}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

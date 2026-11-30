'use client';

import { Icon } from '@/components/ui';
import s from './FormFooter.module.css';

/** Bottom action bar of the create / edit forms: status note on the left, buttons on the right. */
export default function FormFooter({ icon = 'clock', note, children }) {
  return (
    <div className={s.bar}>
      <p className={s.note}><Icon name={icon} size={16} />{note}</p>
      <div className={s.actions}>{children}</div>
    </div>
  );
}

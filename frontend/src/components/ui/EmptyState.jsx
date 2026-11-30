'use client';

import Icon from './Icon';
import s from './EmptyState.module.css';

/** Empty / error / no-access panel. `tone="error"` for failures. `action` is a node (usually a <Button/>). */
export default function EmptyState({ icon = 'cal', title, text, action, tone }) {
  return (
    <div className={s.box} data-tone={tone}>
      <span className={s.ico}><Icon name={icon} size={22} /></span>
      <h3 className={s.title}>{title}</h3>
      {text && <p className={s.text}>{text}</p>}
      {action && <div className={s.action}>{action}</div>}
    </div>
  );
}

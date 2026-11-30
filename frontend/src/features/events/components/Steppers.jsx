'use client';

import { Fragment } from 'react';
import { cn } from '@/lib/cn';
import { Icon } from '@/components/ui';
import { STATUSES } from '../constants';
import s from './Steppers.module.css';

/** EV-03 wizard header: STEP n + title, connected by lines. */
export function WizardStepper({ steps, current }) {
  return (
    <ol className={s.wizard} aria-label="Create event steps">
      {steps.map((st, i) => {
        const state = i < current ? 'done' : i === current ? 'active' : 'todo';
        return (
          <Fragment key={st.title}>
            <li className={cn(s.wStep, s[state])} aria-current={state === 'active' ? 'step' : undefined}>
              <span className={s.num}>{state === 'done' ? <Icon name="check" size={16} /> : i + 1}</span>
              <span className={s.wText}><small>STEP {i + 1}</small><b>{st.title}</b></span>
            </li>
            {i < steps.length - 1 && <li className={cn(s.wLine, i < current && s.lineDone)} aria-hidden />}
          </Fragment>
        );
      })}
    </ol>
  );
}

/** EV-02 lifecycle: Draft → Published → Open → Closed → Archived (PL-006). */
export function LifecycleStepper({ status }) {
  const cur = STATUSES.indexOf(status);
  return (
    <ol className={s.life}>
      {STATUSES.map((st, i) => {
        const state = i < cur ? 'done' : i === cur ? 'active' : 'todo';
        return (
          <li key={st} className={cn(s.lStep, s[state])} aria-current={state === 'active' ? 'step' : undefined}>
            <div className={s.lTrack}>
              <i className={cn(s.seg, i > 0 && i <= cur && s.segOn, i === 0 && s.segHidden)} />
              <span className={s.dot}>{state === 'done' ? <Icon name="check" size={16} /> : i + 1}</span>
              <i className={cn(s.seg, i < cur && s.segOn, i === STATUSES.length - 1 && s.segHidden)} />
            </div>
            <span className={s.lLabel}>{st}</span>
          </li>
        );
      })}
    </ol>
  );
}

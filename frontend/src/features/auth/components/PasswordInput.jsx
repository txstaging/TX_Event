'use client';

import { useState } from 'react';
import { Icon, Input } from '@/components/ui';
import s from './PasswordInput.module.css';

/** Password field with a show/hide toggle. Spread the Field render props onto it. */
export default function PasswordInput({ invalid, ...rest }) {
  const [show, setShow] = useState(false);
  return (
    <div className={s.wrap}>
      <Input type={show ? 'text' : 'password'} invalid={invalid} className={s.input} {...rest} />
      <button type="button" className={s.toggle} onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
        <Icon name={show ? 'eye-off' : 'eye'} size={18} />
      </button>
    </div>
  );
}

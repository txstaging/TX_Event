'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import s from './Toast.module.css';

const ToastCtx = createContext(null);
const ICON = { success: 'check-circle', error: 'x-circle', info: 'info' };

/**
 * Confirmations ("HF toasts", bottom-right, 5 s). Usage:
 *   const toast = useToast(); toast.success('Event published', { action: { label: 'Undo', onClick } });
 * Error toasts offer a retry the same way: toast.error("Couldn't save changes", { action: { label: 'Retry', onClick } }).
 */
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const [mounted, setMounted] = useState(false); // the portal target (document.body) only exists in the browser
  useEffect(() => setMounted(true), []);
  const dismiss = useCallback((id) => setItems((l) => l.filter((t) => t.id !== id)), []);
  const push = useCallback((tone, message, opts = {}) => {
    const id = Math.random().toString(36).slice(2);
    setItems((l) => [...l, { id, tone, message, action: opts.action }]);
    setTimeout(() => dismiss(id), opts.duration ?? 5000);
  }, [dismiss]);
  const api = useMemo(() => ({
    success: (m, o) => push('success', m, o),
    error: (m, o) => push('error', m, o),
    info: (m, o) => push('info', m, o),
  }), [push]);
  return (
    <ToastCtx.Provider value={api}>
      {children}
      {mounted && createPortal(
        <div className={s.stack} aria-live="polite">
          {items.map((t) => (
            <div key={t.id} className={`${s.toast} ${s[t.tone]}`} role={t.tone === 'error' ? 'alert' : 'status'}>
              <Icon name={ICON[t.tone]} size={20} className={s.icon} />
              <span className={s.msg}>{t.message}</span>
              {t.action && <button type="button" className={s.action} onClick={() => { t.action.onClick?.(); dismiss(t.id); }}>{t.action.label}</button>}
              <button type="button" className={s.close} onClick={() => dismiss(t.id)} aria-label="Dismiss"><Icon name="x" size={16} /></button>
            </div>
          ))}
        </div>, document.body)}
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

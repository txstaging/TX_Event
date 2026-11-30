'use client';

import { useEffect, useState } from 'react';
import { Banner, Button, Field, Input, Modal } from '@/components/ui';
import s from '../notifications.module.css';

/** DLG · NT-02a Schedule message — pick a future date and time. onConfirm receives a Date. */
export default function ScheduleDialog({ open, recipients, onClose, onConfirm }) {
  const [date, setDate] = useState('');
  const [time, setTime] = useState('09:00');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setDate(''); setTime('09:00'); setErrors({}); setBusy(false); } }, [open]);

  const submit = async () => {
    const e = {};
    if (!date) e.date = 'Pick a date.';
    if (!time) e.time = 'Pick a time.';
    if (!e.date && !e.time && new Date(`${date}T${time}`) <= new Date()) e.date = 'Schedule a time in the future.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    await onConfirm(new Date(`${date}T${time}`));
  };

  return (
    <Modal open={open} onClose={onClose} title="Schedule message" subtitle="The message is queued and sent automatically at this time."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={submit}>Schedule</Button></>}>
      <div className="stack" style={{ gap: 16 }}>
        <div className={s.grid2}>
          <Field label="Date" required error={errors.date}>{(p) => <Input {...p} type="date" invalid={!!errors.date} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
          <Field label="Time" required error={errors.time}>{(p) => <Input {...p} type="time" invalid={!!errors.time} value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
        </div>
        <Banner tone="info" icon="info">Audience is re-checked at send time: {recipients} recipients today, after consent and duplicate filters.</Banner>
      </div>
    </Modal>
  );
}

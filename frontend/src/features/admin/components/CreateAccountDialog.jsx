'use client';

import { useEffect, useState } from 'react';
import { Banner, Button, Checkbox, Field, Input, Modal, Select, useToast } from '@/components/ui';
import { errorText, fieldErrors } from '@/lib/formErrors';
import { adminApi } from '../api';
import { ROLES } from '../mock';
import s from './CreateAccountDialog.module.css';

const EXTRAS = [
  ['create', 'Create events (DEC-EV-01)'],
  ['emergency', 'Emergency Publishing (DEC-M7-01)'],
  ['supervisor', 'Supervisor (DEC-RL-01)'],
];

/** DLG US-02 Create team account. Validates e-mail and password, then confirms with a toast. */
export default function CreateAccountDialog({ open, onClose, onCreated }) {
  const toast = useToast();
  const [f, setF] = useState({ fullName: '', email: '', role: ROLES[2], extras: [] });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (open) { setF({ fullName: '', email: '', role: ROLES[2], extras: [] }); setErrors({}); } }, [open]);
  const toggle = (k) => setF((p) => ({ ...p, extras: p.extras.includes(k) ? p.extras.filter((x) => x !== k) : [...p.extras, k] }));

  const submit = async (e) => {
    e.preventDefault();
    const next = {};
    if (f.fullName.trim().length < 2) next.fullName = 'Enter their full name';
    if (!/^\S+@\S+\.\S+$/.test(f.email)) next.email = 'Enter a valid e-mail address';
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      await adminApi.createMember(f);
      toast.success(`Account created — an invitation was sent to ${f.email}`);
      onCreated?.(f);
      onClose();
    } catch (err) {
      const fe = fieldErrors(err, { fullName: 'fullName', email: 'email' });
      if (err.code === 'EMAIL_IN_USE' || err.code === 'ROLE_EXISTS') fe.email = err.message;
      setErrors(Object.keys(fe).length ? fe : { form: errorText(err) });
    } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Create team account" subtitle="We email them an invitation to set their password. Roles apply to the selected event only."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="create-account" loading={busy}>Create account</Button></>}>
      <form id="create-account" className={s.form} onSubmit={submit} noValidate>
        {errors.form && <Banner tone="error" title="Could not create the account">{errors.form}</Banner>}
        <Field label="Email" required hint="Used to sign in" error={errors.email}>
          {(p) => <Input {...p} type="email" invalid={!!errors.email} placeholder="lina.adel@txevents.example" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}
        </Field>
        <Field label="Full name" required hint="Shown on the team list" error={errors.fullName}>
          {(p) => <Input {...p} invalid={!!errors.fullName} placeholder="Lina Adel" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />}
        </Field>
        <Field label="Role" required hint="Per event">{(p) => <Select {...p} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} options={ROLES.slice(1)} />}</Field>
        <div className={s.checks}>
          {EXTRAS.map(([k, label]) => <Checkbox key={k} label={label} checked={f.extras.includes(k)} onChange={() => toggle(k)} />)}
        </div>
      </form>
    </Modal>
  );
}

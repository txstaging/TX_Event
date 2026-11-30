'use client';

import { useState } from 'react';
import { Button, Field, Input, Modal } from '@/components/ui';
import { fieldErrors, errorText } from '@/lib/formErrors';
import { platformApi } from '../api';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const blank = () => ({ organizationName: '', ownerEmail: '', ownerName: '' });

/** DLG · PA-01a Create organizer account. */
export default function CreateOrganizerDialog({ open, onClose, onCreated }) {
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const close = () => { setErrors({}); setF(blank()); onClose(); };

  const submit = async () => {
    const er = {};
    if (!f.organizationName.trim()) er.organizationName = 'Enter the organization name';
    if (!EMAIL_RE.test(f.ownerEmail.trim())) er.ownerEmail = 'Enter a valid email, like owner@company.com';
    if (f.ownerName.trim().length < 2) er.ownerName = 'Enter the owner’s full name';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    try { const org = await platformApi.createOrganizer({ ...f, organizationName: f.organizationName.trim(), ownerEmail: f.ownerEmail.trim() }); onCreated(org, f.ownerEmail.trim()); close(); }
    catch (err) {
      const fe = fieldErrors(err, { name: 'organizationName', ownerEmail: 'ownerEmail', ownerName: 'ownerName' });
      setErrors(Object.keys(fe).length ? fe : { ownerEmail: err.code === 'EMAIL_IN_USE' ? err.message : errorText(err) });
    } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={close} title="Create an organizer account"
      subtitle="This person becomes the Owner of the organization. They see only their organization’s events and create accounts for their own team."
      footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" loading={busy} onClick={submit}>Create account</Button></>}>
      <Field label="Organization name" required hint="Shown on their events" error={errors.organizationName}>
        {(p) => <Input {...p} value={f.organizationName} invalid={!!errors.organizationName} onChange={set('organizationName')} autoFocus />}
      </Field>
      <Field label="Owner email" required hint="Used to sign in" error={errors.ownerEmail}>
        {(p) => <Input {...p} type="email" value={f.ownerEmail} invalid={!!errors.ownerEmail} onChange={set('ownerEmail')} />}
      </Field>
      <Field label="Owner name" required hint="We email them an invitation to set their password" error={errors.ownerName}>
        {(p) => <Input {...p} value={f.ownerName} invalid={!!errors.ownerName} onChange={set('ownerName')} />}
      </Field>
    </Modal>
  );
}

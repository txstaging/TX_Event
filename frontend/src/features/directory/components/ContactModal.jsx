'use client';

import { useEffect, useState } from 'react';
import { Banner, Button, Checkbox, Field, Input, Modal, Select, useToast } from '@/components/ui';
import { fieldErrors } from '@/lib/formErrors';
import { directoryApi, CONTACT_ACCESS_OPTIONS } from '../api';

const BLANK = { name: '', email: '', access: 'representative', invite: false };

/** Assign a contact (optionally with an invite to the partner portal) to a partner (EX-001, EX-002). */
export default function ContactModal({ open, partnerId, partnerName, onClose, onAdded }) {
  const toast = useToast();
  const [v, setV] = useState(BLANK);
  const [errs, setErrs] = useState({});
  const [banner, setBanner] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setV(BLANK); setErrs({}); setBanner(''); } }, [open]);

  const set = (k) => (e) => { setV((x) => ({ ...x, [k]: e.target.value })); setErrs((x) => ({ ...x, [k]: undefined })); };
  const submit = async (e) => {
    e.preventDefault();
    const local = {};
    if (!v.name.trim()) local.name = 'Name is required';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) local.email = 'Enter a valid email address';
    if (Object.keys(local).length) { setErrs(local); return; }
    setBusy(true); setBanner('');
    try {
      const res = await directoryApi.addContact(partnerId, v);
      toast.success(`${v.name.trim()} added to ${partnerName || 'the partner'}`);
      onAdded({ id: res.contact.id, name: res.contact.name, email: res.contact.email, accessKey: res.contact.access, access: res.contact.access === 'admin' ? 'Admin' : 'Representative' });
    } catch (err) {
      const f = fieldErrors(err);
      setErrs({ name: f.name, email: f.email || (err.code === 'CONTACT_EXISTS' || err.code === 'EMAIL_IN_USE' ? err.message : undefined) });
      if (!Object.keys(f).length && !['CONTACT_EXISTS', 'EMAIL_IN_USE'].includes(err.code)) setBanner(err.status === 403 ? 'Your role is not allowed to assign contacts.' : err.message);
    } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Add contact / partner user" subtitle={partnerName}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="partner-contact" loading={busy}>Add contact</Button></>}>
      <form id="partner-contact" onSubmit={submit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {banner && <Banner tone="error" title="Could not add">{banner}</Banner>}
        <Field label="Name" required error={errs.name}>{(p) => <Input {...p} invalid={!!errs.name} value={v.name} onChange={set('name')} autoFocus />}</Field>
        <Field label="Email" required error={errs.email}>{(p) => <Input {...p} type="email" invalid={!!errs.email} value={v.email} onChange={set('email')} />}</Field>
        <Field label="Access">{(p) => <Select {...p} value={v.access} onChange={set('access')} options={CONTACT_ACCESS_OPTIONS} />}</Field>
        <Checkbox checked={v.invite} onChange={(e) => setV((x) => ({ ...x, invite: e.target.checked }))} label="Invite to the partner portal (sends an invitation email)" />
      </form>
    </Modal>
  );
}

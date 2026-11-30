'use client';

import { useEffect, useState } from 'react';
import { Banner, Button, Field, Modal, Select, useToast } from '@/components/ui';
import { errorText } from '@/lib/formErrors';
import { adminApi } from '../api';
import { ROLES } from '../mock';

/** Change a member's role on this event (US-01 row action). `member` = the row, or null when closed. */
export default function ChangeRoleDialog({ member, onClose, onChanged }) {
  const toast = useToast();
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setRole(member?.role || ''); setError(''); }, [member]);

  const submit = async () => {
    if (role === member.role) return onClose();
    setBusy(true); setError('');
    try {
      await adminApi.changeRole(member, role);
      toast.success(`${member.name} is now ${role}`);
      onChanged?.();
      onClose();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <Modal open={!!member} onClose={onClose} title={`Change role for ${member?.name}`} subtitle="The new role applies to this event only. The change is logged."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={submit}>Save role</Button></>}>
      {error && <Banner tone="error" title="Could not change the role">{error}</Banner>}
      <Field label="Role" required>{(p) => <Select {...p} value={role} onChange={(e) => setRole(e.target.value)} options={ROLES.slice(1)} />}</Field>
    </Modal>
  );
}

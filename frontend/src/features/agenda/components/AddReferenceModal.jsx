'use client';

import { useEffect, useState } from 'react';
import { Banner, Button, Field, Input, Modal, Select, useToast } from '@/components/ui';
import { useAsync } from '@/lib/hooks';
import { fieldErrors } from '@/lib/formErrors';
import { agendaApi, BOOKING_RULES } from '../api';
import s from '../SetupPage.module.css';

const KINDS = { tracks: 'track', rooms: 'room', types: 'session type' };

/** Add a track, room or session type (AG-02). Validation errors from the API land on the fields. */
export default function AddReferenceModal({ kind, venues, onClose, onAdded }) {
  const toast = useToast();
  const [v, setV] = useState({ name: '', nameAr: '', venueId: '', zoneId: '', capacity: '', rule: 'first_come' });
  const [errs, setErrs] = useState({});
  const [banner, setBanner] = useState('');
  const [busy, setBusy] = useState(false);
  const zones = useAsync(() => (kind === 'rooms' && v.venueId ? agendaApi.zones(v.venueId) : Promise.resolve([])), [kind, v.venueId]);
  useEffect(() => { if (!kind) { setV({ name: '', nameAr: '', venueId: '', zoneId: '', capacity: '', rule: 'first_come' }); setErrs({}); setBanner(''); } }, [kind]);
  if (!kind) return null;

  const set = (k) => (e) => { setV((x) => ({ ...x, [k]: e.target.value, ...(k === 'venueId' ? { zoneId: '' } : {}) })); setErrs((x) => ({ ...x, [k]: undefined })); };
  const submit = async (e) => {
    e.preventDefault();
    const local = {};
    if (!v.name.trim()) local.name = 'Name is required';
    if (kind === 'rooms' && !v.venueId) local.venueId = 'Choose a venue';
    if (Object.keys(local).length) { setErrs(local); return; }
    setBusy(true); setBanner('');
    try {
      await agendaApi.add(kind, { ...v, id: `${kind}-${Date.now()}`, sessions: 0 });
      toast.success(`${KINDS[kind][0].toUpperCase()}${KINDS[kind].slice(1)} “${v.name.trim()}” added`);
      onAdded();
    } catch (err) {
      const f = fieldErrors(err);
      setErrs({ name: f.name, venueId: f.venueId, zoneId: f.zoneId, capacity: f.capacity });
      if (!Object.keys(f).length) setBanner(err.message);
    } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={`Add ${KINDS[kind]}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="agenda-add" loading={busy}>Add {KINDS[kind]}</Button></>}>
      <form id="agenda-add" onSubmit={submit} className={s.form} noValidate>
        {banner && <Banner tone="error" title="Could not add">{banner}</Banner>}
        <Field label="Name (English)" required error={errs.name}>{(p) => <Input {...p} invalid={!!errs.name} value={v.name} onChange={set('name')} autoFocus />}</Field>
        <Field label="Name (Arabic)">{(p) => <Input {...p} dir="auto" value={v.nameAr} onChange={set('nameAr')} />}</Field>
        {kind === 'rooms' && (
          <>
            <Field label="Venue" required error={errs.venueId}>{(p) => <Select {...p} invalid={!!errs.venueId} value={v.venueId} onChange={set('venueId')} placeholder="Choose venue" options={(venues || []).map((x) => ({ value: x.id, label: x.name }))} />}</Field>
            <Field label="Zone" error={errs.zoneId}>{(p) => <Select {...p} value={v.zoneId} onChange={set('zoneId')} placeholder={v.venueId ? 'No zone' : 'Choose a venue first'} disabled={!v.venueId} options={(zones.data || []).map((x) => ({ value: x.id, label: x.name }))} />}</Field>
            <Field label="Capacity" error={errs.capacity} hint="Leave empty if not applicable">{(p) => <Input {...p} type="number" min="1" value={v.capacity} onChange={set('capacity')} />}</Field>
          </>
        )}
        {kind === 'types' && <Field label="Default rule">{(p) => <Select {...p} value={v.rule} onChange={set('rule')} options={BOOKING_RULES} />}</Field>}
      </form>
    </Modal>
  );
}

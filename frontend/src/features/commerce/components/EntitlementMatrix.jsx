'use client';

import { useEffect, useState } from 'react';
import { Button, Card, EmptyState, Skeleton, useToast } from '@/components/ui';
import { isForbidden } from '@/lib/txAdapt';
import { cn } from '@/lib/cn';
import { commerceApi } from '../api';
import s from './EntitlementMatrix.module.css';

const STATES = {
  y: { glyph: '✓', label: 'Included', tone: s.y },
  b: { glyph: 'B', label: 'Booking required', tone: s.b },
  u: { glyph: '↑', label: 'Upgrade', tone: s.u },
  n: { glyph: '—', label: 'Prohibited', tone: s.n },
};
const ORDER = ['y', 'b', 'u', 'n'];

/** TK-01 entitlement matrix: scrolls inside its card (sticky first column); every cell cycles through the four rights. */
export default function EntitlementMatrix() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [rows, setRows] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setError(null);
    commerceApi.matrix().then(
      (d) => { if (live) { setData(d); setRows(d.rows.map((r) => ({ ...r, cells: [...r.cells] }))); setDirty(false); } },
      (e) => { if (live) setError(e); },
    );
    return () => { live = false; };
  }, [tick]);

  const cycle = (ri, ci) => {
    setRows((rs) => rs.map((r, i) => (i !== ri ? r : { ...r, cells: r.cells.map((c, j) => (j === ci ? ORDER[(ORDER.indexOf(c) + 1) % ORDER.length] : c)) })));
    setDirty(true);
  };
  const save = async () => {
    setSaving(true);
    try {
      const fresh = await commerceApi.saveMatrix(rows, data);
      setData(fresh); setRows(fresh.rows.map((r) => ({ ...r, cells: [...r.cells] }))); setDirty(false);
      toast.success('Entitlement matrix saved · rights re-checked on the server');
    } catch (e) {
      toast.error(isForbidden(e) ? 'Only the organizer owner can change entitlements' : e.message || 'Could not save the matrix');
    } finally { setSaving(false); }
  };

  return (
    <Card title="Entitlement matrix" subtitle="Zone / session access by pass (TK-001, TK-002)"
      action={<Button variant={dirty ? 'primary' : 'secondary'} loading={saving} disabled={!dirty} onClick={save}>Save</Button>}>
      {error ? (isForbidden(error)
        ? <EmptyState icon="shield" title="No access to the matrix" text="Your role does not include pass and entitlement data." />
        : <EmptyState tone="error" icon="shield" title="Could not load the entitlement matrix" text={error.message} action={<Button onClick={() => setTick((t) => t + 1)}>Try again</Button>} />)
        : !rows ? <Skeleton height={240} /> : (
        <>
          <div className={s.scroll} tabIndex={0} role="region" aria-label="Entitlement matrix">
            <table className={s.table}>
              <thead>
                <tr><th scope="col">Zone / session group</th>{data.passes.map((p) => <th key={p} scope="col" className={s.c}>{p}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map((r, ri) => (
                  <tr key={r.id}>
                    <th scope="row">{r.label}</th>
                    {r.cells.map((c, ci) => (
                      <td key={ci} className={s.c}>
                        <button type="button" className={cn(s.cell, STATES[c].tone)} onClick={() => cycle(ri, ci)}
                          aria-label={`${r.label} for ${data.passes[ci]}: ${STATES[c].label}. Activate to change.`}>{STATES[c].glyph}</button>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className={s.legend}>
            {ORDER.map((k) => <li key={k}><span className={cn(s.glyph, STATES[k].tone)}>{STATES[k].glyph}</span>{STATES[k].label}</li>)}
          </ul>
        </>
      )}
    </Card>
  );
}

'use client';

import { Card, Field, Input, Toggle } from '@/components/ui';
import s from '../FormBuilderPage.module.css';

const CHOICE = ['Single choice', 'Multiple choice', 'Interests (tags)'];

/** Right-hand "Field settings" card of the form builder. */
export default function FieldSettings({ field, onChange }) {
  if (!field) {
    return <Card title="Field settings" subtitle="Select a field to edit it" className={s.settings}><p className={s.hint}>Choose a row in the list to change its labels, options and rules.</p></Card>;
  }
  const hasOptions = CHOICE.includes(field.type);
  return (
    <Card title="Field settings" subtitle={field.label || 'Untitled field'} className={s.settings}>
      <div className={s.settingsBody}>
        <Field label="Label (English)" required hint="Shown on the form" error={field.label.trim() ? undefined : 'Label is required'}>
          {(p) => <Input {...p} value={field.label} invalid={!field.label.trim()} onChange={(e) => onChange({ label: e.target.value })} />}
        </Field>
        <Field label="التسمية (عربي)" required hint="تظهر في النموذج" className={s.rtl}>
          {(p) => <Input {...p} dir="auto" value={field.labelAr} onChange={(e) => onChange({ labelAr: e.target.value })} />}
        </Field>
        {hasOptions && (
          <Field label="Options" hint="One per line">
            {(p) => <Input {...p} value={field.options} onChange={(e) => onChange({ options: e.target.value })} />}
          </Field>
        )}
        <div className={s.reqRow}>
          <span>Required</span>
          <Toggle checked={field.required} onChange={(required) => onChange({ required })} aria-label="Required" />
        </div>
      </div>
    </Card>
  );
}

'use client';

import s from './charts.module.css';

/** Donut with a centred label. segments: [{ name, value, color }] — the first segment's share is `centerValue` by default. */
export default function Donut({ segments, size = 124, thickness = 16, centerValue, centerLabel }) {
  const total = segments.reduce((a, b) => a + b.value, 0) || 1;
  const r = (size - thickness) / 2, c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className={s.donut} style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={segments.map((x) => `${x.name} ${x.value}`).join(', ')}>
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          {segments.map((sg) => { const len = (sg.value / total) * c; const el = <circle key={sg.name} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={sg.color} strokeWidth={thickness} strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-acc} />; acc += len; return el; })}
        </g>
      </svg>
      <div className={s.donutCenter}><b>{centerValue ?? `${Math.round((segments[0].value / total) * 100)}%`}</b><small>{centerLabel}</small></div>
    </div>
  );
}

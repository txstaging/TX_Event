'use client';

import s from './charts.module.css';

/** Simple vertical bar chart. data: [{ label, value }] · `highlight` = index drawn in the strong colour. */
export default function BarChart({ data, height = 150, color = '#dccce6', highlightColor = '#0a3f8b', highlight }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <div className={s.bars} style={{ height }} role="img" aria-label="Bar chart">
      {data.map((d, i) => (
        <div key={d.label} className={s.barCol}>
          <i style={{ height: `${(d.value / max) * 100}%`, background: i === highlight ? highlightColor : color }} title={`${d.label}: ${d.value}`} />
          <small>{d.label}</small>
        </div>
      ))}
    </div>
  );
}

'use client';

import { useId, useState } from 'react';
import s from './charts.module.css';

/**
 * Responsive multi-series line/area chart (pure SVG, scales with its container).
 * series: [{ name, color, data:number[], dashed?, area? }] · labels: string[] (x axis, same length as data)
 */
export default function LineChart({ series, labels = [], height = 240, yTicks = 4, yMax, formatTooltip }) {
  const gid = useId();
  const W = 640, H = height, padL = 34, padR = 8, padT = 10, padB = 26;
  const max = yMax ?? (Math.ceil(Math.max(...series.flatMap((x) => x.data)) / (yTicks * 10)) * (yTicks * 10) || 1);
  const n = Math.max(...series.map((x) => x.data.length));
  const x = (i) => padL + (i * (W - padL - padR)) / Math.max(1, n - 1);
  const y = (v) => padT + (1 - v / max) * (H - padT - padB);
  const [hover, setHover] = useState(null);
  const path = (d) => d.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const labelStep = Math.ceil(labels.length / 6) || 1;

  return (
    <div className={s.chart}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={series.map((x0) => x0.name).join(', ')} onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.round((((e.clientX - r.left) / r.width) * W - padL) / ((W - padL - padR) / Math.max(1, n - 1))); setHover(Math.max(0, Math.min(n - 1, i))); }}>
        <defs>{series.map((x0, k) => x0.area && <linearGradient key={k} id={`${gid}${k}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={x0.color} stopOpacity=".16" /><stop offset="1" stopColor={x0.color} stopOpacity="0" /></linearGradient>)}</defs>
        {Array.from({ length: yTicks + 1 }).map((_, i) => { const v = (max / yTicks) * i; return (<g key={i}><line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} className={s.grid} /><text x={padL - 8} y={y(v) + 4} textAnchor="end" className={s.tick}>{Math.round(v)}</text></g>); })}
        {labels.map((l, i) => i % labelStep === 0 && <text key={i} x={x(i)} y={H - 6} textAnchor="middle" className={s.tick}>{l}</text>)}
        {series.map((x0, k) => x0.area && <path key={`a${k}`} d={`${path(x0.data)} L${x(x0.data.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={`url(#${gid}${k})`} />)}
        {series.map((x0, k) => <path key={k} d={path(x0.data)} fill="none" stroke={x0.color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={x0.dashed ? '5 4' : undefined} />)}
        {hover != null && <><line x1={x(hover)} x2={x(hover)} y1={padT} y2={H - padB} className={s.cursor} />{series.map((x0, k) => <circle key={k} cx={x(hover)} cy={y(x0.data[hover])} r="4.5" fill="#fff" stroke={x0.color} strokeWidth="2.4" />)}</>}
      </svg>
      {hover != null && (
        <div className={s.tip} style={{ left: `${(x(hover) / W) * 100}%` }}>
          <small>{labels[hover]}</small>
          {series.map((x0) => <b key={x0.name}>{formatTooltip ? formatTooltip(x0, x0.data[hover]) : `${x0.data[hover]} ${x0.name.toLowerCase()}`}</b>)}
        </div>
      )}
    </div>
  );
}

export function Legend({ items }) {
  return <ul className={s.legend}>{items.map((i) => <li key={i.name}><i style={{ background: i.color }} />{i.name}</li>)}</ul>;
}

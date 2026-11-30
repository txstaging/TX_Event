'use client';

import { cn } from '@/lib/cn';
import s from './Avatar.module.css';

const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
export default function Avatar({ name, size = 36, className }) {
  return <span className={cn(s.avatar, className)} style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }} title={name}>{initials(name)}</span>;
}

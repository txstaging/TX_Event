'use client';

import { cn } from '@/lib/cn';
import s from './Skeleton.module.css';

export default function Skeleton({ width = '100%', height = 14, radius = 6, className }) {
  return <span className={cn(s.sk, className)} style={{ width, height, borderRadius: radius }} aria-hidden />;
}

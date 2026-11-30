'use client';

import { cn } from '@/lib/cn';

// Icons are SVG files in /public/icons (name.svg → <Icon name="name"/>). They are rendered as CSS masks so they take
// `currentColor` (the Figma exports carry fixed stroke colours). To add an icon: drop `name.svg` into public/icons.
export default function Icon({ name, size = 18, className, title, ...rest }) {
  const url = `/icons/${name}.svg`;
  return (
    <span
      className={cn('tx-icon', className)}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      style={{
        display: 'inline-block', flex: 'none', width: size, height: size, backgroundColor: 'currentColor',
        WebkitMask: `url("${url}") center / contain no-repeat`,
        mask: `url("${url}") center / contain no-repeat`,
      }}
      {...rest}
    />
  );
}

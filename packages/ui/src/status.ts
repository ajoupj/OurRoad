import type { CopyKey } from '@modu/copy';

export const STATUS_VARIANTS = {
  met: { copyKey: 'route.status.met', icon: '✓', fg: 'brand.teal', bg: 'brand.teal-bg' },
  recommended: {
    copyKey: 'route.badge.recommended',
    icon: '★',
    fg: 'ink.inverse',
    bg: 'brand.route',
  },
  passable: {
    copyKey: 'status.passable',
    icon: '✓',
    fg: 'brand.teal',
    bg: 'brand.teal-bg',
  },
  blocked: { copyKey: 'status.blocked', icon: '✕', fg: 'status.danger', bg: 'status.danger-bg' },
  demo: { copyKey: 'badge.demo', icon: '◇', fg: 'ink.900', bg: 'surface.chip' },
} as const satisfies Record<string, { copyKey: CopyKey; icon: string; fg: string; bg: string }>;

export type StatusVariant = keyof typeof STATUS_VARIANTS;

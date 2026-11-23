import { t } from '@modu/copy';
import type { CSSProperties, ReactNode } from 'react';
import { STATUS_VARIANTS, type StatusVariant } from '../status.ts';

const cssVar = (path: string) => `var(--color-${path.replace(/\./g, '-')})`;

const base: CSSProperties = {
  minHeight: 'var(--size-touch-min-ios-pt)',
  minWidth: 'var(--size-touch-min-ios-pt)',
  padding: 'var(--space-2) var(--space-5)',
  borderRadius: 'var(--radius-control)',
  font: 'inherit',
  fontWeight: 700,
  cursor: 'pointer',
};

export interface ButtonProps {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
  busy?: boolean;
  type?: 'button' | 'submit';
}

export function Button({
  children,
  onClick,
  variant = 'primary',
  disabled = false,
  busy = false,
  type = 'button',
}: ButtonProps) {
  const primary = variant === 'primary';
  const inactive = disabled || busy;
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={inactive}
      aria-busy={busy || undefined}
      style={{
        ...base,
        minHeight: primary ? 'var(--size-primary-action)' : base.minHeight,
        border:
          primary && !inactive
            ? 'none'
            : `1.5px solid ${cssVar(inactive ? 'line.default' : 'line.control')}`,
        background: cssVar(inactive ? 'surface.sunken' : primary ? 'brand.route' : 'surface.card'),
        color: cssVar(inactive ? 'ink.600' : primary ? 'ink.inverse' : 'ink.900'),
        cursor: inactive ? 'not-allowed' : 'pointer',
      }}
    >
      {children}
    </button>
  );
}

export interface SwitchProps {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}

export function Switch({ label, checked, onChange, disabled = false }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        ...base,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 'var(--space-3)',
        border: 'none',
        background: 'transparent',
        color: cssVar('ink.900'),
        padding: 'var(--space-2)',
      }}
    >
      <span>{label}</span>
      <span
        aria-hidden="true"
        style={{
          display: 'inline-flex',
          justifyContent: checked ? 'flex-end' : 'flex-start',
          width: 52,
          height: 32,
          padding: 3,
          boxSizing: 'border-box',
          borderRadius: 'var(--radius-pill)',
          background: cssVar(checked ? 'brand.teal' : 'line.control'),
        }}
      >
        <span
          style={{
            width: 26,
            height: 26,
            borderRadius: 'var(--radius-pill)',
            background: cssVar('ink.inverse'),
          }}
        />
      </span>
    </button>
  );
}

export function StatusBadge({ variant }: { variant: StatusVariant }) {
  const v = STATUS_VARIANTS[variant];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 'var(--space-1)',
        padding: 'var(--space-1) var(--space-3)',
        borderRadius: 'var(--radius-pill)',
        background: cssVar(v.bg),
        color: cssVar(v.fg),
        fontSize: 'var(--type-caption-size)',
        lineHeight: 'var(--type-caption-line)',
        fontWeight: 700,
      }}
    >
      <span aria-hidden="true">{v.icon}</span>
      {t(v.copyKey)}
    </span>
  );
}

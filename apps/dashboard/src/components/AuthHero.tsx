import { t } from '@modu/copy';
import type { CSSProperties } from 'react';
import { BrandMark } from './BrandMark.tsx';

const BALLS = [
  'var(--color-brand-teal)',
  'var(--color-brand-coral-deep)',
  'var(--color-brand-navy)',
  'var(--color-brand-mint-deep)',
];

export function AuthHero() {
  return (
    <div className="auth-hero">
      <p className="brand" style={{ margin: 0 }}>
        <BrandMark />
        {t('dashboard.title')}
      </p>
      <p className="auth-hero-title">
        <span>{t('admin.login.hero.mark')}</span>
        <br />
        {t('admin.login.hero.rest')}
      </p>
      <ul className="auth-balls" aria-hidden="true">
        {BALLS.map((ball, i) => (
          <li
            key={ball}
            style={{ '--ball': ball, animationDelay: `${i * 60}ms` } as CSSProperties}
          />
        ))}
      </ul>
    </div>
  );
}

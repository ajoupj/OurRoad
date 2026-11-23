'use client';

import { isCopyKey, t } from '@modu/copy';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { safeNext } from '../../lib/next-path.ts';

const field = { display: 'grid', gap: 'var(--space-2)' } as const;

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [needTotp, setNeedTotp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const totp = String(form.get('totp_code') ?? '').trim();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: String(form.get('email') ?? ''),
          password: String(form.get('password') ?? ''),
          ...(totp ? { totp_code: totp } : {}),
        }),
      });
      if (res.status === 204) {
        router.replace(safeNext(params.get('next')));
        router.refresh();
        return;
      }
      const body = (await res.json().catch(() => null)) as {
        type?: string;
        title_key?: string;
      } | null;
      if (body?.type?.endsWith('/totp-required')) setNeedTotp(true);
      setError(
        body?.title_key && isCopyKey(body.title_key) ? t(body.title_key) : t('admin.login.failed'),
      );
    } catch {
      setError(t('admin.login.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} style={{ display: 'grid', gap: 'var(--space-4)', maxWidth: 360 }}>
      <label style={field}>
        {t('admin.login.email')}
        <input name="email" type="email" autoComplete="username" required />
      </label>
      <label style={field}>
        {t('admin.login.password')}
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      {needTotp ? (
        <label style={field}>
          {t('admin.login.totp')}
          <input
            name="totp_code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            autoComplete="one-time-code"
            aria-describedby="totp-help"
            required
            autoFocus
          />
          <span id="totp-help">{t('admin.login.totp_help')}</span>
        </label>
      ) : null}
      {error ? (
        <p role="alert" style={{ margin: 0, color: 'var(--color-status-danger)' }}>
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={busy} aria-busy={busy}>
        {t('admin.login.submit')}
      </button>
    </form>
  );
}

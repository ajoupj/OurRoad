'use client';

import { ADMIN_PASSWORD_MIN } from '@modu/contracts';
import { isCopyKey, t } from '@modu/copy';
import Link from 'next/link';
import { useActionState } from 'react';
import { acceptInvite, type AcceptState } from './actions.ts';

export function AcceptForm({ token, needTotp }: { token: string; needTotp: boolean }) {
  const [state, action, pending] = useActionState<AcceptState | null, FormData>(acceptInvite, null);
  if (state?.ok) {
    return (
      <div role="status" style={{ display: 'grid', gap: 'var(--space-3)' }}>
        <p style={{ margin: 0 }}>{t('admin.invite.done')}</p>
        <Link href="/login">{t('admin.invite.go_login')}</Link>
      </div>
    );
  }
  const field = { display: 'grid', gap: 'var(--space-1)' } as const;
  return (
    <form action={action} style={{ display: 'grid', gap: 'var(--space-3)', maxWidth: 420 }}>
      <input type="hidden" name="token" value={token} />
      <label style={field}>
        {t('admin.invite.password')}
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={ADMIN_PASSWORD_MIN}
          required
        />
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
            required
          />
        </label>
      ) : null}
      {state && !state.ok ? (
        <p role="alert" style={{ margin: 0, color: 'var(--color-status-danger)' }}>
          {isCopyKey(state.messageKey) ? t(state.messageKey) : t('admin.login.failed')}
        </p>
      ) : null}
      <button type="submit" disabled={pending} aria-busy={pending}>
        {t('admin.invite.submit')}
      </button>
    </form>
  );
}

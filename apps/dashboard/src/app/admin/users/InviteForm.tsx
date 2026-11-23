'use client';

import type { AdminRole } from '@modu/contracts';
import { isCopyKey, t, type CopyKey } from '@modu/copy';
import { useActionState } from 'react';
import { inviteUser, type ActionState } from './actions.ts';

export function InviteForm({
  roles,
  organizationId,
}: {
  roles: AdminRole[];
  organizationId: number;
}) {
  const [state, action, pending] = useActionState<ActionState | null, FormData>(inviteUser, null);
  const field = { display: 'grid', gap: 'var(--space-1)' } as const;
  return (
    <form action={action} style={{ display: 'grid', gap: 'var(--space-3)', maxWidth: 420 }}>
      <label style={field}>
        {t('admin.users.email')}
        <input name="email" type="email" required />
      </label>
      <label style={field}>
        {t('admin.users.name')}
        <input name="name" required maxLength={60} />
      </label>
      <label style={field}>
        {t('admin.users.role')}
        <select name="role" defaultValue="MUNI_VIEWER">
          {roles.map((r) => (
            <option key={r} value={r}>
              {t(`admin.role.${r}` as CopyKey)}
            </option>
          ))}
        </select>
      </label>
      <label style={field}>
        {t('admin.users.organization_id')}
        <input
          name="organization_id"
          type="number"
          min={1}
          defaultValue={organizationId}
          required
        />
      </label>
      <button type="submit" disabled={pending} aria-busy={pending}>
        {t('admin.users.invite')}
      </button>
      {state ? (
        <div role={state.ok ? 'status' : 'alert'}>
          <p style={{ margin: 0 }}>
            {state.messageKey && isCopyKey(state.messageKey) ? t(state.messageKey) : null}
          </p>
          {state.invitePath ? (
            <code data-testid="invite-link" style={{ wordBreak: 'break-all' }}>
              {state.invitePath}
            </code>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}

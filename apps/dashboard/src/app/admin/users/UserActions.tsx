'use client';

import type { AdminRole, AdminUser } from '@modu/contracts';
import { isCopyKey, t, type CopyKey } from '@modu/copy';
import { useActionState } from 'react';
import { updateUser, type ActionState } from './actions.ts';

export function UserActions({
  user,
  roles,
  self,
}: {
  user: AdminUser;
  roles: AdminRole[];
  self: boolean;
}) {
  const [state, action, pending] = useActionState<ActionState | null, FormData>(updateUser, null);
  if (self) return null;
  return (
    <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', alignItems: 'center' }}>
      <form action={action} style={{ display: 'flex', gap: 'var(--space-2)' }}>
        <input type="hidden" name="user_id" value={user.user_id} />
        <input type="hidden" name="row_version" value={user.row_version} />
        <label>
          <span style={{ position: 'absolute', left: -9999 }}>{t('admin.users.role')}</span>
          <select name="role" defaultValue={user.role}>
            {roles.map((r) => (
              <option key={r} value={r}>
                {t(`admin.role.${r}` as CopyKey)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={pending}>
          {t('admin.users.save_role')}
        </button>
      </form>
      {user.pending_invite ? null : (
        <form action={action}>
          <input type="hidden" name="user_id" value={user.user_id} />
          <input type="hidden" name="row_version" value={user.row_version} />
          <input type="hidden" name="is_active" value={user.is_active ? 'false' : 'true'} />
          <button type="submit" disabled={pending}>
            {t(user.is_active ? 'admin.users.deactivate' : 'admin.users.activate')}
          </button>
        </form>
      )}
      {state ? (
        <span role={state.ok ? 'status' : 'alert'}>
          {state.messageKey && isCopyKey(state.messageKey) ? t(state.messageKey) : null}
        </span>
      ) : null}
    </div>
  );
}

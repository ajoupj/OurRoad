'use server';

import { apiCall, problemKey } from '../../../lib/admin-api.ts';

export interface AcceptState {
  ok: boolean;
  messageKey: string;
}

export async function acceptInvite(
  _prev: AcceptState | null,
  form: FormData,
): Promise<AcceptState> {
  const token = String(form.get('token') ?? '');
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return { ok: false, messageKey: 'admin.invite.invalid' };
  const totp = String(form.get('totp_code') ?? '').trim();
  const r = await apiCall(`/v1/admin/invites/${token}/accept`, {
    method: 'POST',
    body: { password: String(form.get('password') ?? ''), ...(totp ? { totp_code: totp } : {}) },
  });
  if (r.status === 204) return { ok: true, messageKey: 'admin.invite.done' };
  if (r.status === 404) return { ok: false, messageKey: 'admin.invite.invalid' };
  return { ok: false, messageKey: problemKey(r.body) ?? 'admin.login.failed' };
}

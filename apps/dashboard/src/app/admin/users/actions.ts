'use server';

import { AdminRole } from '@modu/contracts';
import { revalidatePath } from 'next/cache';
import { adminWrite, problemKey } from '../../../lib/admin-api.ts';

export interface ActionState {
  ok: boolean;
  messageKey: string | null;
  invitePath?: string;
}

export async function inviteUser(_prev: ActionState | null, form: FormData): Promise<ActionState> {
  const role = AdminRole.safeParse(form.get('role'));
  const r = await adminWrite('/v1/admin/users', 'POST', {
    email: String(form.get('email') ?? '').trim(),
    name: String(form.get('name') ?? '').trim(),
    role: role.success ? role.data : 'MUNI_VIEWER',
    organization_id: Number(form.get('organization_id')),
  });
  if (r.status !== 201)
    return { ok: false, messageKey: problemKey(r.body) ?? 'admin.login.failed' };
  revalidatePath('/admin/users');
  const invite = (r.body as { invite: { path: string } }).invite;
  return { ok: true, messageKey: 'admin.users.invited', invitePath: invite.path };
}

export async function updateUser(_prev: ActionState | null, form: FormData): Promise<ActionState> {
  const userId = String(form.get('user_id') ?? '');
  const rowVersion = String(form.get('row_version') ?? '');
  const body: Record<string, unknown> = {};
  const role = AdminRole.safeParse(form.get('role'));
  if (role.success) body.role = role.data;
  const active = form.get('is_active');
  if (active === 'true' || active === 'false') body.is_active = active === 'true';
  const r = await adminWrite(
    `/v1/admin/users/${encodeURIComponent(userId)}`,
    'PATCH',
    body,
    rowVersion,
  );
  if (r.status !== 200)
    return { ok: false, messageKey: problemKey(r.body) ?? 'admin.login.failed' };
  revalidatePath('/admin/users');
  return { ok: true, messageKey: 'admin.users.saved' };
}

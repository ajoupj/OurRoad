import { z } from 'zod';
import { AdminRole } from '../enums.ts';
import {
  ADMIN_PASSWORD_MAX,
  ADMIN_PASSWORD_MIN,
  AdminOrganization,
  AdminUserPublicId,
  TotpCode,
} from './auth.ts';

export const ADMIN_INVITE_HOURS = 24;
export const ADMIN_USERS_MAX_LIMIT = 100;

export const AdminUser = z
  .strictObject({
    user_id: AdminUserPublicId,
    email: z.email(),
    name: z.string(),
    role: AdminRole,
    organization: AdminOrganization,
    is_active: z.boolean(),
    pending_invite: z.boolean(),
    locked: z.boolean(),
    last_login_at: z.iso.datetime().nullable(),
    created_at: z.iso.datetime(),
    row_version: z.number().int().positive(),
  })
  .meta({ id: 'AdminUser' });
export type AdminUser = z.infer<typeof AdminUser>;

export const AdminUsersQuery = z
  .strictObject({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(ADMIN_USERS_MAX_LIMIT).default(50),
  })
  .meta({ id: 'AdminUsersQuery' });

export const AdminUsersResponse = z
  .strictObject({ items: z.array(AdminUser), next_cursor: z.string().nullable() })
  .meta({ id: 'AdminUsersResponse' });
export type AdminUsersResponse = z.infer<typeof AdminUsersResponse>;

export const AdminUserParams = z.strictObject({ userId: AdminUserPublicId });

export const AdminUserCreateRequest = z
  .strictObject({
    email: z.email().max(254),
    name: z.string().trim().min(1).max(60),
    role: AdminRole,
    organization_id: z.number().int().positive(),
  })
  .meta({ id: 'AdminUserCreateRequest' });
export type AdminUserCreateRequest = z.infer<typeof AdminUserCreateRequest>;

export const AdminInviteLink = z.strictObject({
  path: z.string().regex(/^\/invite\/[A-Za-z0-9_-]{43}$/),
  expires_at: z.iso.datetime(),
});

export const AdminUserCreatedResponse = z
  .strictObject({ user: AdminUser, invite: AdminInviteLink })
  .meta({ id: 'AdminUserCreatedResponse' });
export type AdminUserCreatedResponse = z.infer<typeof AdminUserCreatedResponse>;

export const AdminUserPatchRequest = z
  .strictObject({ role: AdminRole.optional(), is_active: z.boolean().optional() })
  .refine((v) => v.role !== undefined || v.is_active !== undefined, {
    message: 'role or is_active required',
  })
  .meta({ id: 'AdminUserPatchRequest' });
export type AdminUserPatchRequest = z.infer<typeof AdminUserPatchRequest>;

export const AdminInviteParams = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });

export const AdminInviteResponse = z
  .strictObject({
    email: z.email(),
    name: z.string(),
    role: AdminRole,
    organization_name: z.string(),
    expires_at: z.iso.datetime(),
    totp: z
      .strictObject({ secret: z.string().regex(/^[A-Z2-7]{32}$/), otpauth_uri: z.string() })
      .nullable(),
  })
  .meta({ id: 'AdminInviteResponse' });
export type AdminInviteResponse = z.infer<typeof AdminInviteResponse>;

export const AdminInviteAcceptRequest = z
  .strictObject({
    password: z.string().min(ADMIN_PASSWORD_MIN).max(ADMIN_PASSWORD_MAX),
    totp_code: TotpCode.optional(),
  })
  .meta({ id: 'AdminInviteAcceptRequest' });
export type AdminInviteAcceptRequest = z.infer<typeof AdminInviteAcceptRequest>;

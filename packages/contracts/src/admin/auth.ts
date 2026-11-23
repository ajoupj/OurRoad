import { z } from 'zod';
import { AdminRole } from '../enums.ts';

export const ADMIN_SESSION_COOKIE = 'modu_admin_session';
export const CSRF_HEADER = 'x-csrf-token';
export const ADMIN_LOCK_AFTER_FAILURES = 5;
export const ADMIN_LOCK_MINUTES = 15;
export const ADMIN_SESSION_IDLE_MINUTES = 30;
export const ADMIN_SESSION_MAX_HOURS = 12;
export const ADMIN_PASSWORD_MIN = 12;
export const ADMIN_PASSWORD_MAX = 256;
export const TOTP_REQUIRED_ROLES: readonly AdminRole[] = ['OPERATOR', 'MUNI_ADMIN'];

export const AdminUserPublicId = z.string().regex(/^us_[0-9A-HJKMNP-TV-Z]{26}$/);
export const TotpCode = z.string().regex(/^\d{6}$/);

export const AdminLoginRequest = z
  .strictObject({
    email: z.email().max(254),
    password: z.string().min(1).max(ADMIN_PASSWORD_MAX),
    totp_code: TotpCode.optional(),
  })
  .meta({ id: 'AdminLoginRequest' });
export type AdminLoginRequest = z.infer<typeof AdminLoginRequest>;

export const AdminOrganization = z.strictObject({
  id: z.number().int().positive(),
  name: z.string(),
});

export const AdminMeResponse = z
  .strictObject({
    user_id: AdminUserPublicId,
    name: z.string(),
    email: z.email(),
    role: AdminRole,
    organization: AdminOrganization,
    regions: z.array(z.string()),
    csrf_token: z.string().min(20),
  })
  .meta({ id: 'AdminMeResponse' });
export type AdminMeResponse = z.infer<typeof AdminMeResponse>;

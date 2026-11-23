import { z } from 'zod';
import { AdminRole } from '../enums.ts';
import { AdminUserPublicId } from './auth.ts';

export const ADMIN_AUDIT_MAX_LIMIT = 200;

export const AuditAction = z.enum([
  'LOGIN_SUCCESS',
  'LOGIN_FAILED',
  'LOGIN_LOCKED',
  'LOGOUT',
  'ACCESS_DENIED',
  'USER_INVITED',
  'USER_UPDATED',
  'INVITE_ACCEPTED',
  'REPORT_TRANSITION',
  'REPORT_MERGED',
  'PHOTO_VIEW',
  'ISSUE_INSPECTED',
  'ACTION_PLANNED',
  'ACTION_UPDATED',
  'POLICY_CREATED',
  'JOB_RUN_REQUESTED',
]);
export type AuditAction = z.infer<typeof AuditAction>;

export const AdminAuditQuery = z
  .strictObject({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(ADMIN_AUDIT_MAX_LIMIT).default(50),
    action: AuditAction.optional(),
  })
  .meta({ id: 'AdminAuditQuery' });

export const AuditLogEntry = z.strictObject({
  at: z.iso.datetime(),
  actor: z.strictObject({ user_id: AdminUserPublicId, role: AdminRole }).nullable(),
  action: z.string(),
  target_type: z.string(),
  target_id: z.string(),
  summary: z.record(z.string(), z.unknown()),
  request_id: z.string().nullable(),
});

export const AdminAuditResponse = z
  .strictObject({ items: z.array(AuditLogEntry), next_cursor: z.string().nullable() })
  .meta({ id: 'AdminAuditResponse' });
export type AdminAuditResponse = z.infer<typeof AdminAuditResponse>;

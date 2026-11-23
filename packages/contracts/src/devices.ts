import { z } from 'zod';
import { PolicyVersionId } from './meta.ts';

export const DevicePlatform = z.enum(['ios', 'android']);
export type DevicePlatform = z.infer<typeof DevicePlatform>;

export const AppVersion = z.string().regex(/^\d{1,3}\.\d{1,3}\.\d{1,4}$/);

export const DeviceToken = z.string().regex(/^[A-Za-z0-9_-]{22}$/);

export const DeviceRegisterRequest = z
  .strictObject({ platform: DevicePlatform, app_version: AppVersion })
  .meta({ id: 'DeviceRegisterRequest' });
export type DeviceRegisterRequest = z.infer<typeof DeviceRegisterRequest>;

export const DeviceRegisterResponse = z
  .object({
    device_token: DeviceToken.describe('1회만 노출. 앱은 보안 저장소에 둔다(expo-secure-store).'),
    issued_at: z.iso.datetime(),
    policy_version: PolicyVersionId,
  })
  .meta({ id: 'DeviceRegisterResponse' });
export type DeviceRegisterResponse = z.infer<typeof DeviceRegisterResponse>;

export const DEVICE_AUTH_SCHEME = 'Device';

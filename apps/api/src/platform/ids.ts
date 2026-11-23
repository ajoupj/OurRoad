import { createHmac, randomBytes } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function ulid(now = Date.now()): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const rand = randomBytes(16);
  let random = '';
  for (let i = 0; i < 16; i++) random += CROCKFORD[rand[i]! % 32];
  return time + random;
}

export const requestId = (): string => `req_${ulid()}`;

export const newDeviceToken = (): string => randomBytes(16).toString('base64url');

export const deviceTokenHash = (pepper: string, token: string): Buffer =>
  createHmac('sha256', pepper).update(token).digest();

export const ipHash = (pepper: string, ip: string): string =>
  createHmac('sha256', pepper).update(`ip:${ip}`).digest('hex').slice(0, 32);

export const isoSeconds = (d: Date): string => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

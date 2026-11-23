import {
  DeviceRegisterRequest,
  DeviceRegisterResponse,
  type DeviceRegisterResponse as DeviceRegisterResponseT,
} from '@modu/contracts';
import { device } from '@modu/db';
import type { ServerContext } from '../context.ts';
import { deviceTokenHash, isoSeconds, newDeviceToken } from './ids.ts';
import { getActivePolicy } from './policy.ts';
import { ProblemError } from './problem.ts';
import { LIMITS } from './rate-limit.ts';

export function registerDeviceRoutes(ctx: ServerContext): void {
  const { app, db, pool, config, rateLimit } = ctx;
  app.post(
    '/v1/devices',
    {
      schema: { body: DeviceRegisterRequest, response: { 201: DeviceRegisterResponse } },
      onRequest: [rateLimit(LIMITS['API-001'])],
    },
    async (req, reply) => {
      const body = req.body as DeviceRegisterRequest;
      const policy = await getActivePolicy(pool, req.log);
      if (!policy) throw new ProblemError('maintenance');
      const token = newDeviceToken();
      await db.insert(device).values({
        tokenHash: deviceTokenHash(config.DEVICE_TOKEN_PEPPER, token),
        platform: body.platform,
        appVersion: body.app_version,
      });
      const res: DeviceRegisterResponseT = {
        device_token: token,
        issued_at: isoSeconds(new Date()),
        policy_version: policy.version,
      };
      return reply.code(201).send(res);
    },
  );
}

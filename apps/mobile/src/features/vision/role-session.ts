import {
  bridgeCall,
  bridgeInitFor,
  keyedModelIds,
  planRoles,
  roleParams,
  type BridgeInit,
  type RolePick,
  type RolePlan,
  type RoleRunner,
  type RoleRunOptions,
} from '@modu/vision-engine';
import { AiModelKeyResponse, AiModelsResponse } from '@modu/contracts';
import type { ApiClient } from '../../api/client.ts';

export interface PreparedRoles {
  origin: string;
  plan: RolePlan;
  init: Omit<BridgeInit, 'id' | 'type'>;
  params: Record<string, Record<string, number | undefined>>;
}

async function keysFor(client: ApiClient, picks: readonly RolePick[]) {
  const keys = new Map<string, string>();
  for (const id of keyedModelIds(picks)) {
    const r = await client.post(
      `/v1/ai/models/${encodeURIComponent(id)}/key`,
      {},
      AiModelKeyResponse,
    );
    keys.set(id, r.key_b64);
  }
  return keys;
}

export async function prepareRoles(
  client: ApiClient,
  roles: readonly string[],
): Promise<PreparedRoles | null> {
  try {
    const res = await client.get('/v1/ai/models', AiModelsResponse);
    const plan = planRoles(res, roles);
    if (!plan) return null;
    const init = bridgeInitFor(plan, plan.primary, await keysFor(client, plan.primary));
    return { origin: plan.origin, plan, init, params: roleParams(plan.primary) };
  } catch {
    return null;
  }
}

export async function fallbackInit(
  client: ApiClient,
  prepared: PreparedRoles,
): Promise<Pick<PreparedRoles, 'init' | 'params'> | null> {
  const fb = prepared.plan.fallback;
  if (!fb) return null;
  try {
    return {
      init: bridgeInitFor(prepared.plan, fb, await keysFor(client, fb)),
      params: roleParams(fb),
    };
  } catch {
    return null;
  }
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((ok, fail) => {
    const timer = setTimeout(() => fail(new Error(`${what} timeout`)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        ok(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        fail(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

export interface RoleSession extends RoleRunner {
  ready(): Promise<boolean>;
  start(init: Omit<BridgeInit, 'id' | 'type'>): void;
  onMessage(data: string): void;
  dispose(): void;
}

export function createRoleSession(opts: {
  inject: (js: string) => void;
  readyTimeoutMs?: number;
  runTimeoutMs?: number;
}): RoleSession {
  const readyMs = opts.readyTimeoutMs ?? 60_000;
  const runMs = opts.runTimeoutMs ?? 20_000;
  let init: Omit<BridgeInit, 'id' | 'type'> | null = null;
  let pageUp = false;
  let nextId = 1;
  let settle: (ok: boolean) => void = () => {};
  let readyP = new Promise<boolean>((ok) => (settle = ok));
  const pending = new Map<number, Pending>();

  const sendInit = () => {
    if (!init || !pageUp) return;
    const id = nextId++;
    pending.set(id, { resolve: () => settle(true), reject: () => settle(false) });
    opts.inject(bridgeCall({ id, type: 'init', ...init }));
  };

  return {
    ready: () => withTimeout(readyP, readyMs, 'engine').catch(() => false),
    start(i) {
      init = i;
      readyP = new Promise<boolean>((ok) => (settle = ok));
      sendInit();
    },
    async run(role: string, imageB64: string, o?: RoleRunOptions) {
      if (!(await this.ready())) throw new Error('not ready');
      const id = nextId++;
      const p = new Promise<unknown>((resolve, reject) => pending.set(id, { resolve, reject }));
      opts.inject(
        bridgeCall({
          id,
          type: 'analyze',
          role,
          image_b64: imageB64,
          ...(o?.options ? { options: o.options } : {}),
          ...(o?.crop ? { crop: o.crop } : {}),
        }),
      );
      return withTimeout(p, runMs, 'analyze').finally(() => pending.delete(id));
    },
    onMessage(data: string) {
      let msg: { id?: unknown; ok?: unknown; result?: unknown; error?: unknown; page?: unknown };
      try {
        msg = JSON.parse(data) as typeof msg;
      } catch {
        return;
      }
      if (typeof msg.id !== 'number') return;
      if (msg.id === 0 && msg.page === true) {
        if (pageUp) readyP = new Promise<boolean>((ok) => (settle = ok));
        pageUp = true;
        sendInit();
        return;
      }
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.ok === true) p.resolve(msg.result);
      else p.reject(new Error(typeof msg.error === 'string' ? msg.error : 'bridge error'));
    },
    dispose() {
      for (const p of pending.values()) p.reject(new Error('disposed'));
      pending.clear();
      settle(false);
      init = null;
    },
  };
}

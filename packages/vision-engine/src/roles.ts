import type { BridgeFile, BridgeInit, BridgeRoleModel } from './bridge.ts';

export interface ApiModelLike {
  id: string;
  version: string;
  task: string;
  sha256: string;
  bytes: number;
  model_url: string | null;
  manifest_url: string | null;
  manifest_sha256: string | null;
  manifest_bytes: number | null;
  min_confidence: number;
  delivery?: { format: 'orrmod01'; plaintext_sha256: string; plaintext_bytes: number } | null;
  params?: Record<string, number | undefined> | null;
}
export interface ApiModelsLike {
  engine: { js: BridgeFile; wasm: BridgeFile } | null;
  models: ApiModelLike[];
  roles?: Partial<Record<string, { task: string; primary: string; fallback: string | null }>>;
}

export interface RolePick {
  role: string;
  model: ApiModelLike;
}
export interface RolePlan {
  origin: string;
  engine: { js: BridgeFile; wasm: BridgeFile };
  primary: RolePick[];
  fallback: RolePick[] | null;
}

const ORIGIN = /^(https:\/\/[^/?#\s]+)\//;
const originOf = (url: string) => ORIGIN.exec(url)?.[1] ?? null;
const loadable = (m: ApiModelLike | undefined): m is ApiModelLike =>
  Boolean(m && m.model_url && m.manifest_url && m.manifest_sha256 && m.manifest_bytes);

export function planRoles(res: ApiModelsLike, roles: readonly string[]): RolePlan | null {
  if (!res.engine) return null;
  const byId = new Map(res.models.map((m) => [m.id, m]));
  const primary: RolePick[] = [];
  const fallback: RolePick[] = [];
  let anyFallback = false;
  for (const role of roles) {
    const b = res.roles?.[role];
    const p = b ? byId.get(b.primary) : undefined;
    if (!loadable(p)) return null;
    const f = b?.fallback ? byId.get(b.fallback) : undefined;
    primary.push({ role, model: p });
    if (loadable(f)) {
      fallback.push({ role, model: f });
      anyFallback = true;
    } else fallback.push({ role, model: p });
  }
  const origin = originOf(res.engine.js.url);
  const urls = [
    res.engine.js.url,
    res.engine.wasm.url,
    ...[...primary, ...fallback].flatMap((x) => [x.model.model_url!, x.model.manifest_url!]),
  ];
  if (!origin || urls.some((u) => originOf(u) !== origin)) return null;
  return { origin, engine: res.engine, primary, fallback: anyFallback ? fallback : null };
}

export const keyedModelIds = (picks: readonly RolePick[]) => [
  ...new Set(picks.filter((x) => x.model.delivery).map((x) => x.model.id)),
];

export function bridgeInitFor(
  plan: Pick<RolePlan, 'engine'>,
  picks: readonly RolePick[],
  keys: ReadonlyMap<string, string>,
): Omit<BridgeInit, 'id' | 'type'> {
  const models: BridgeRoleModel[] = picks.map(({ role, model: m }) => {
    const base: BridgeRoleModel = {
      role,
      onnx: { url: m.model_url!, sha256: m.sha256, bytes: m.bytes },
      manifest: { url: m.manifest_url!, sha256: m.manifest_sha256!, bytes: m.manifest_bytes! },
    };
    if (!m.delivery) return base;
    const key = keys.get(m.id);
    if (!key) throw new Error(`missing key for ${m.id}`);
    return {
      ...base,
      decrypt: {
        key_b64: key,
        plaintext_sha256: m.delivery.plaintext_sha256,
        plaintext_bytes: m.delivery.plaintext_bytes,
      },
    };
  });
  return { engine: plan.engine, models };
}

export const roleParams = (picks: readonly RolePick[]) =>
  Object.fromEntries(picks.map((x) => [x.role, x.model.params ?? {}])) as Record<
    string,
    Record<string, number | undefined>
  >;

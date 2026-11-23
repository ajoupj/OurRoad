import type { AiEngine, AiModel, AiModelsResponse } from '@modu/contracts';
import { DEFAULT_MIN_CONFIDENCE, parseCatalog, type ModelCatalog } from '@modu/vision-engine';
import catalogJson from '../../../../engines/models/catalog.json' with { type: 'json' };
import type { Pool, PoolClient } from 'pg';

type Db = Pool | PoolClient;

export const bundledCatalog: ModelCatalog = parseCatalog(catalogJson);

export function engineInfo(
  baseUrl: string | null,
  catalog: ModelCatalog = bundledCatalog,
): AiEngine | null {
  const e = catalog.engine;
  if (!baseUrl || !e) return null;
  const base = `${baseUrl.replace(/\/$/, '')}/engine/${e.version}`;
  return {
    version: e.version,
    js: { url: `${base}/ourroadengine.js`, sha256: e.js.sha256, bytes: e.js.bytes },
    wasm: { url: `${base}/ourroadengine.wasm`, sha256: e.wasm.sha256, bytes: e.wasm.bytes },
  };
}

export async function syncAiModels(db: Db, catalog: ModelCatalog): Promise<{ upserted: number }> {
  for (const m of catalog.models) {
    await db.query(
      `insert into ops.ai_model (model_id, task, version, catalog_status, sha256, bytes, min_confidence,
                                 license, scope, inactive_reason, synced_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
       on conflict (model_id) do update set task = excluded.task, version = excluded.version,
         catalog_status = excluded.catalog_status, sha256 = excluded.sha256, bytes = excluded.bytes,
         min_confidence = excluded.min_confidence, license = excluded.license, scope = excluded.scope,
         inactive_reason = excluded.inactive_reason, synced_at = now(), updated_at = now()`,
      [
        m.id,
        m.task,
        m.version,
        m.status,
        m.sha256,
        m.bytes,
        m.min_confidence ?? null,
        m.license,
        m.scope,
        m.disabled_reason ?? null,
      ],
    );
  }
  return { upserted: catalog.models.length };
}

export async function isUsableModel(db: Db, modelId: string): Promise<boolean> {
  const r = await db.query(
    `select 1 from ops.ai_model
     where model_id = $1 and catalog_status = 'ACTIVE' and not operator_paused`,
    [modelId],
  );
  return r.rowCount === 1;
}

const manifestOf = (id: string) => bundledCatalog.models.find((x) => x.id === id);

export async function listUsableModels(db: Db, baseUrl: string | null): Promise<AiModel[]> {
  const r = await db.query<{
    model_id: string;
    task: AiModel['task'];
    version: string;
    sha256: string;
    bytes: number;
    min_confidence: number | null;
    license: string;
    scope: string;
  }>(
    `select model_id, task, version, sha256, bytes, min_confidence, license, scope from ops.ai_model
     where catalog_status = 'ACTIVE' and not operator_paused order by model_id`,
  );
  const base = baseUrl ? baseUrl.replace(/\/$/, '') : null;
  return r.rows.map((m) => ({
    id: m.model_id,
    task: m.task,
    version: m.version,
    sha256: m.sha256,
    bytes: m.bytes,
    model_url: base
      ? `${base}/${m.model_id}/${m.sha256}.${manifestOf(m.model_id)?.delivery ? 'model' : 'onnx'}`
      : null,
    manifest_url: base ? `${base}/${m.model_id}/${m.sha256}.json` : null,
    manifest_sha256: manifestOf(m.model_id)?.manifest_sha256 ?? null,
    manifest_bytes: manifestOf(m.model_id)?.manifest_bytes ?? null,
    min_confidence:
      m.min_confidence === null
        ? DEFAULT_MIN_CONFIDENCE
        : Math.round(Number(m.min_confidence) * 100) / 100,
    license: m.license,
    scope: m.scope,
    ...deliveryFields(m.model_id),
  }));
}

function deliveryFields(
  id: string,
): Pick<AiModel, 'variant' | 'engine_kind' | 'delivery' | 'params'> {
  const c = manifestOf(id);
  const d = c?.delivery;
  return {
    variant: c?.variant ?? null,
    engine_kind: c?.engine_kind ?? null,
    delivery: d
      ? {
          format: d.format,
          plaintext_sha256: d.plaintext_sha256,
          plaintext_bytes: d.plaintext_bytes,
        }
      : null,
    params: c?.params ?? null,
  };
}

export function usableRoles(
  models: readonly Pick<AiModel, 'id'>[],
  catalog: ModelCatalog = bundledCatalog,
): NonNullable<AiModelsResponse['roles']> {
  const ok = new Set(models.map((m) => m.id));
  const out: NonNullable<AiModelsResponse['roles']> = {};
  for (const [role, b] of Object.entries(catalog.roles ?? {}) as [
    keyof NonNullable<AiModelsResponse['roles']>,
    NonNullable<ModelCatalog['roles']>[keyof NonNullable<ModelCatalog['roles']>],
  ][]) {
    if (!b) continue;
    const ids = [b.primary, b.fallback].filter((x): x is string => Boolean(x) && ok.has(x!));
    if (ids.length === 0) continue;
    out[role] = { task: b.task, primary: ids[0]!, fallback: ids[1] ?? null };
  }
  return out;
}

export type ModelKeys = Partial<Record<'landcover' | 'bus' | 'shade' | 'utci', string>>;

export async function modelKey(
  db: Db,
  modelId: string,
  keys: ModelKeys,
): Promise<{ kind: 'ok'; key: string } | { kind: 'not-found' } | { kind: 'not-ready' }> {
  const d = manifestOf(modelId)?.delivery;
  if (!d || !(await isUsableModel(db, modelId))) return { kind: 'not-found' };
  const key = keys[d.key_id];
  return key ? { kind: 'ok', key } : { kind: 'not-ready' };
}

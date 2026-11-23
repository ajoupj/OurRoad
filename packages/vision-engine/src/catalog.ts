import { z } from 'zod';

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const ModelId = z.string().regex(/^[a-z0-9][a-z0-9-]{1,79}$/);

export const ModelStatus = z.enum(['ACTIVE', 'DISABLED']);
export type ModelStatus = z.infer<typeof ModelStatus>;

export const ModelTask = z.enum(['detection', 'recognition', 'segmentation']);
export type ModelTask = z.infer<typeof ModelTask>;

export const CatalogModel = z
  .object({
    id: ModelId,
    task: ModelTask,
    version: z.string().min(1),
    status: ModelStatus,
    manifest: z.string().optional(),
    model_file: z.string().optional(),
    sample: z.string().optional(),
    sha256: Sha256,
    bytes: z.number().int().positive(),
    manifest_sha256: Sha256.optional(),
    manifest_bytes: z.number().int().positive().optional(),
    min_confidence: z.number().min(0).max(1).optional(),
    license: z.string().min(1),
    source: z.string().min(1),
    scope: z.string().min(1),
    disabled_reason: z.string().optional(),
    variant: z.enum(['int8', 'fp32']).optional(),
    engine_kind: z.enum(['yolox', 'rtdetr', 'ctc', 'segmentation']).optional(),
    delivery: z
      .object({
        format: z.literal('orrmod01'),
        key_id: z.enum(['landcover', 'bus', 'shade', 'utci']),
        plaintext_sha256: Sha256,
        plaintext_bytes: z.number().int().positive(),
      })
      .optional(),
    params: z
      .object({
        confidenceThreshold: z.number().min(0).max(1).optional(),
        nmsThreshold: z.number().min(0).max(1).optional(),
        maxDetections: z.number().int().positive().max(100).optional(),
        minTextConfidence: z.number().min(0).max(1).optional(),
        cropMargin: z.number().min(0).max(0.5).optional(),
      })
      .strict()
      .optional(),
  })
  .refine(
    (m) =>
      m.status !== 'ACTIVE' ||
      (m.manifest && m.model_file && m.manifest_sha256 && m.manifest_bytes),
    { message: 'ACTIVE model needs manifest, model_file and manifest hash' },
  )
  .refine((m) => m.status !== 'DISABLED' || Boolean(m.disabled_reason), {
    message: 'DISABLED model needs disabled_reason',
  });
export type CatalogModel = z.infer<typeof CatalogModel>;

const EngineFile = z.object({
  file: z.string(),
  sha256: Sha256,
  bytes: z.number().int().positive(),
});

export const CatalogEngine = z.object({
  version: z.string().regex(/^[0-9a-f]{12}$/),
  emscripten: z.string(),
  commit: z.string(),
  ci_run: z.string(),
  js: EngineFile,
  wasm: EngineFile,
});
export type CatalogEngine = z.infer<typeof CatalogEngine>;

export const AI_ROLES = [
  'report.photo_hint',
  'bus.route_region',
  'bus.route_text',
  'env.landcover',
] as const;
export type CatalogRole = (typeof AI_ROLES)[number];

export const RoleBinding = z
  .object({ task: ModelTask, primary: ModelId, fallback: ModelId.optional() })
  .strict();
export type RoleBinding = z.infer<typeof RoleBinding>;

export const ModelCatalog = z.object({
  version: z.literal(1),
  workspace_root: z.string(),
  models_root: z.string(),
  engine: CatalogEngine.optional(),
  models: z.array(CatalogModel).min(1),
  roles: z.partialRecord(z.enum(AI_ROLES), RoleBinding).optional(),
});
export type ModelCatalog = z.infer<typeof ModelCatalog>;

export class ModelUnavailableError extends Error {
  readonly reason: 'unknown_model' | 'disabled' | 'hash_mismatch' | 'size_mismatch';
  constructor(reason: ModelUnavailableError['reason'], modelId: string) {
    super(`model ${modelId} unavailable: ${reason}`);
    this.name = 'ModelUnavailableError';
    this.reason = reason;
  }
}

export function parseCatalog(raw: unknown): ModelCatalog {
  const catalog = ModelCatalog.parse(raw);
  const ids = new Set<string>();
  for (const m of catalog.models) {
    if (ids.has(m.id)) throw new Error(`duplicate model id ${m.id}`);
    ids.add(m.id);
  }
  for (const [role, b] of Object.entries(catalog.roles ?? {})) {
    if (!b) continue;
    for (const id of [b.primary, b.fallback].filter((x): x is string => Boolean(x))) {
      const m = catalog.models.find((x) => x.id === id);
      if (!m) throw new Error(`role ${role}: unknown model ${id}`);
      if (m.task !== b.task)
        throw new Error(`role ${role}: model ${id} task ${m.task} != ${b.task}`);
      if (m.status !== 'ACTIVE') throw new Error(`role ${role}: model ${id} is not ACTIVE`);
    }
    if (b.fallback === b.primary) throw new Error(`role ${role}: fallback equals primary`);
  }
  return catalog;
}

export const activeModels = (c: ModelCatalog): CatalogModel[] =>
  c.models.filter((m) => m.status === 'ACTIVE');

export function requireActive(c: ModelCatalog, id: string): CatalogModel {
  const m = c.models.find((x) => x.id === id);
  if (!m) throw new ModelUnavailableError('unknown_model', id);
  if (m.status !== 'ACTIVE') throw new ModelUnavailableError('disabled', id);
  return m;
}

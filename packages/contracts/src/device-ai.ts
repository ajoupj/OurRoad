import { z } from 'zod';
import { AiRole } from './enums.ts';

const ModelId = z.string().regex(/^[a-z0-9][a-z0-9-]{1,79}$/);

export const AiModelParams = z
  .strictObject({
    confidenceThreshold: z.number().min(0).max(1).optional(),
    nmsThreshold: z.number().min(0).max(1).optional(),
    maxDetections: z.number().int().positive().max(100).optional(),
    minTextConfidence: z.number().min(0).max(1).optional(),
    cropMargin: z.number().min(0).max(0.5).optional(),
  })
  .meta({ id: 'AiModelParams' });
export type AiModelParams = z.infer<typeof AiModelParams>;

export const AiModel = z
  .strictObject({
    id: ModelId,
    task: z.enum(['detection', 'recognition', 'segmentation']),
    version: z.string(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    bytes: z.number().int().positive(),
    model_url: z.url().nullable(),
    manifest_url: z.url().nullable(),
    manifest_sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
    manifest_bytes: z.number().int().positive().nullable(),
    min_confidence: z.number().min(0).max(1),
    license: z.string(),
    scope: z.string(),
    variant: z.enum(['int8', 'fp32']).nullable().optional(),
    engine_kind: z.enum(['yolox', 'rtdetr', 'ctc', 'segmentation']).nullable().optional(),
    delivery: z
      .strictObject({
        format: z.literal('orrmod01'),
        plaintext_sha256: z.string().regex(/^[0-9a-f]{64}$/),
        plaintext_bytes: z.number().int().positive(),
      })
      .nullable()
      .optional(),
    params: AiModelParams.nullable().optional(),
  })
  .meta({ id: 'AiModel' });
export type AiModel = z.infer<typeof AiModel>;

const EngineFileRef = z.strictObject({
  url: z.url(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().positive(),
});

export const AiEngine = z
  .strictObject({ version: z.string(), js: EngineFileRef, wasm: EngineFileRef })
  .meta({ id: 'AiEngine' });
export type AiEngine = z.infer<typeof AiEngine>;

export const AiRoleBinding = z
  .strictObject({
    task: z.enum(['detection', 'recognition', 'segmentation']),
    primary: ModelId,
    fallback: ModelId.nullable(),
  })
  .meta({ id: 'AiRoleBinding' });
export type AiRoleBinding = z.infer<typeof AiRoleBinding>;

export const AiModelsResponse = z
  .strictObject({
    engine: AiEngine.nullable(),
    models: z.array(AiModel),
    roles: z.partialRecord(AiRole, AiRoleBinding).optional(),
  })
  .meta({ id: 'AiModelsResponse' });
export type AiModelsResponse = z.infer<typeof AiModelsResponse>;

export const AiModelKeyResponse = z
  .strictObject({
    model_id: ModelId,
    key_b64: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  })
  .meta({ id: 'AiModelKeyResponse' });
export type AiModelKeyResponse = z.infer<typeof AiModelKeyResponse>;
export const AiModelKeyParams = z.strictObject({ modelId: ModelId });
export type AiModelKeyParams = z.infer<typeof AiModelKeyParams>;

export const DeviceAiHint = z
  .strictObject({
    model_id: ModelId,
    model_version: z.string().min(1).max(40),
    labels: z
      .array(
        z.strictObject({
          label: z.string().min(1).max(40),
          confidence: z.number().min(0).max(1),
        }),
      )
      .max(5),
  })
  .meta({ id: 'DeviceAiHint' });
export type DeviceAiHint = z.infer<typeof DeviceAiHint>;

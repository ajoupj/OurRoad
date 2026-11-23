import { z } from 'zod';

const Bytes = z.union([z.instanceof(Uint8Array), z.instanceof(ArrayBuffer)]);
const PlainName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);

export const WorkerRequest = z.discriminatedUnion('type', [
  z.object({
    id: z.number().int().nonnegative(),
    type: z.literal('load'),
    files: z.array(z.object({ name: PlainName, bytes: Bytes })).min(2),
    manifestName: PlainName,
  }),
  z.object({
    id: z.number().int().nonnegative(),
    type: z.literal('predict'),
    bytes: Bytes,
    options: z
      .object({
        confidenceThreshold: z.number().min(0).max(1).optional(),
        nmsThreshold: z.number().optional(),
        maxDetections: z.number().int().positive().optional(),
      })
      .default({}),
    includeMasks: z.boolean().default(false),
  }),
  z.object({ id: z.number().int().nonnegative(), type: z.literal('release') }),
  z.object({ id: z.number().int().nonnegative(), type: z.literal('info') }),
]);
export type WorkerRequest = z.input<typeof WorkerRequest>;

export const WorkerResponse = z.union([
  z.object({ id: z.number().int(), ok: z.literal(false), error: z.string() }),
  z.object({ id: z.number().int(), ok: z.literal(true) }).passthrough(),
]);
export type WorkerResponse = z.infer<typeof WorkerResponse>;

export const Detection = z.object({
  classId: z.number().int().nonnegative(),
  label: z.string(),
  confidence: z.number().min(0).max(1),
  box_xywh: z.tuple([z.number(), z.number(), z.number(), z.number()]),
});
export type Detection = z.infer<typeof Detection>;

export const DetectionResult = z
  .object({
    detections: z.array(Detection),
  })
  .passthrough();
export type DetectionResult = z.infer<typeof DetectionResult>;

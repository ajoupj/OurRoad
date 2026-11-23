import { z } from 'zod';

const Confidence = z.number().finite().min(0).max(1);
const Box = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite().nonnegative(),
  z.number().finite().nonnegative(),
]);
const Dimension = z.number().int().positive();
const Timing = z.object({
  preprocessMs: z.number().finite().nonnegative().optional(),
  inferenceMs: z.number().finite().nonnegative().optional(),
  postprocessMs: z.number().finite().nonnegative().optional(),
});

export const NativeBusPhotoResult = z.object({
  width: Dimension,
  height: Dimension,
  detections: z
    .array(
      z.object({
        box: Box,
        score: Confidence,
        route: z.string().max(32),
        textConfidence: Confidence,
      }),
    )
    .max(100),
  timing: z
    .object({
      detectionMs: z.number().finite().nonnegative(),
      recognitionMs: z.number().finite().nonnegative(),
      totalMs: z.number().finite().nonnegative(),
    })
    .optional(),
});
export type NativeBusPhotoResult = z.infer<typeof NativeBusPhotoResult>;

export const NativeVisionCheckResult = z.object({
  kind: z.literal('segmentation'),
  modelId: z.string().min(1),
  width: Dimension,
  height: Dimension,
  totalPixels: z.number().int().positive(),
  classStats: z.array(
    z.object({
      classIndex: z.number().int().nonnegative(),
      labelCode: z.number().int().optional(),
      label: z.string(),
      koreanName: z.string(),
      pixelCount: z.number().int().nonnegative(),
      pixelRatio: Confidence,
    }),
  ),
  timing: Timing.optional(),
});
export type NativeVisionCheckResult = z.infer<typeof NativeVisionCheckResult>;

export function parseNativeBusPhotoResult(json: string): NativeBusPhotoResult {
  return NativeBusPhotoResult.parse(JSON.parse(json));
}

export function parseNativeVisionCheckResult(json: string): NativeVisionCheckResult {
  return NativeVisionCheckResult.parse(JSON.parse(json));
}

export function busRoutes(result: NativeBusPhotoResult): string[] {
  const ranked = result.detections
    .filter((item) => /^\d{1,4}(-\d{1,2})?$/.test(item.route) && item.textConfidence >= 0.8)
    .sort((a, b) => b.score * b.textConfidence - a.score * a.textConfidence);
  return [...new Set(ranked.map((item) => item.route))];
}

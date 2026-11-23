import { z } from 'zod';
import { DetectionResult } from './protocol.ts';

export const RecognitionResult = z
  .object({ text: z.string(), textConfidence: z.number().min(0).max(1) })
  .passthrough();
export type RecognitionResult = z.infer<typeof RecognitionResult>;

export interface RoleRunOptions {
  options?: { confidenceThreshold?: number; nmsThreshold?: number; maxDetections?: number };
  crop?: { x: number; y: number; w: number; h: number; margin?: number };
}

export interface RoleRunner {
  run(role: string, imageB64: string, opts?: RoleRunOptions): Promise<unknown>;
}

export interface BusReadParams {
  confidenceThreshold?: number;
  nmsThreshold?: number;
  maxDetections?: number;
  cropMargin?: number;
  minTextConfidence?: number;
}
export const BUS_READ_DEFAULTS = {
  confidenceThreshold: 0.45,
  nmsThreshold: 0.65,
  maxDetections: 6,
  cropMargin: 0.08,
  minTextConfidence: 0.8,
  maxCrops: 3,
} as const;

const ROUTE_FORM = /^\d{1,4}(-\d{1,2})?$/;

export function normalizeRouteText(text: string): string | null {
  const t = text
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[‐-―−]/g, '-');
  return ROUTE_FORM.test(t) ? t : null;
}

export const sameRoute = (a: string, b: string) =>
  a
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[‐-―−]/g, '-') ===
  b
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[‐-―−]/g, '-');

export interface BusRouteRead {
  route: string | null;
  confidence: number;
  matched: boolean;
  regions: number;
}

export const BUS_ROLES = { region: 'bus.route_region', text: 'bus.route_text' } as const;

export async function readBusRouteNumber(
  runner: RoleRunner,
  imageB64: string,
  params: { region?: BusReadParams; text?: BusReadParams } = {},
  expected?: string,
): Promise<BusRouteRead> {
  const p = { ...BUS_READ_DEFAULTS, ...params.region, ...params.text };
  const det = DetectionResult.parse(
    await runner.run(BUS_ROLES.region, imageB64, {
      options: {
        confidenceThreshold:
          params.region?.confidenceThreshold ?? BUS_READ_DEFAULTS.confidenceThreshold,
        nmsThreshold: params.region?.nmsThreshold ?? BUS_READ_DEFAULTS.nmsThreshold,
        maxDetections: params.region?.maxDetections ?? BUS_READ_DEFAULTS.maxDetections,
      },
    }),
  );
  const boxes = [...det.detections]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, BUS_READ_DEFAULTS.maxCrops);
  let best: { route: string; score: number } | null = null;
  for (const d of boxes) {
    const [x, y, w, h] = d.box_xywh;
    let rec: RecognitionResult;
    try {
      rec = RecognitionResult.parse(
        await runner.run(BUS_ROLES.text, imageB64, {
          crop: { x, y, w, h, margin: params.region?.cropMargin ?? p.cropMargin },
        }),
      );
    } catch {
      continue;
    }
    const route = normalizeRouteText(rec.text);
    if (!route || rec.textConfidence < (params.text?.minTextConfidence ?? p.minTextConfidence))
      continue;
    const score = d.confidence * rec.textConfidence;
    if (!best || score > best.score) best = { route, score };
  }
  return {
    route: best?.route ?? null,
    confidence: best ? Math.round(best.score * 100) / 100 : 0,
    matched: Boolean(best && expected && sameRoute(best.route, expected)),
    regions: boxes.length,
  };
}

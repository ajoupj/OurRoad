import type { CatalogModel } from './catalog.ts';
import type { DetectionResult } from './protocol.ts';

export const HINT_MAX_LABELS = 5;
export const DEFAULT_MIN_CONFIDENCE = 0.5;

export interface DeviceHint {
  model_id: string;
  model_version: string;
  labels: { label: string; confidence: number }[];
}

export type HintModel = Pick<CatalogModel, 'id' | 'version' | 'min_confidence'>;

export function summarizeDetections(model: HintModel, result: DetectionResult): DeviceHint {
  const min = model.min_confidence ?? DEFAULT_MIN_CONFIDENCE;
  const best = new Map<string, number>();
  for (const d of result.detections) {
    if (d.confidence < min) continue;
    best.set(d.label, Math.max(best.get(d.label) ?? 0, d.confidence));
  }
  const labels = [...best.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, HINT_MAX_LABELS)
    .map(([label, confidence]) => ({ label, confidence: Math.round(confidence * 100) / 100 }));
  return { model_id: model.id, model_version: model.version, labels };
}

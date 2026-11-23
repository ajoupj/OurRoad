import type { EvidenceAttribute, EvidenceStatus, ReportCategory } from '@modu/contracts';
import type { EvalPolicy } from './evaluate.ts';

export interface InspectionMeasurements {
  kerb_height_cm?: number;
  slope_pct?: number;
  effective_width_m?: number;
  stairs_present?: boolean;
  passable?: boolean;
}

export interface InspectionEvidenceInput {
  category: ReportCategory;
  result: 'DEFECT_CONFIRMED' | 'NO_DEFECT';
  severity?: 1 | 2 | 3 | null;
  measurements: InspectionMeasurements;
  attribute?: EvidenceAttribute | null;
  constructionUntil?: string | null;
}

export interface EvidenceDraft {
  attribute: EvidenceAttribute;
  status: Exclude<EvidenceStatus, 'UNKNOWN'>;
  valueNum: number | null;
  valueText: string | null;
  validUntil: string | null;
}

export type InspectionEvidenceResult =
  | { ok: true; drafts: EvidenceDraft[] }
  | { ok: false; error: 'measurement_required'; field: keyof InspectionMeasurements };

type Thresholds = EvalPolicy['thresholds'];

const byThreshold = (
  attribute: 'SLOPE' | 'KERB' | 'WIDTH',
  value: number,
  t: Thresholds,
): EvidenceDraft['status'] => {
  if (attribute === 'SLOPE') {
    return Math.abs(value) > t.steep_slope_violation_abs_pct
      ? 'CONFIRMED_VIOLATION'
      : 'CONFIRMED_OK';
  }
  if (attribute === 'KERB')
    return value > t.kerb_violation_cm ? 'CONFIRMED_VIOLATION' : 'CONFIRMED_OK';
  return value < t.width_violation_m ? 'CONFIRMED_VIOLATION' : 'CONFIRMED_OK';
};

const MEASURE_FIELD = {
  SLOPE: 'slope_pct',
  KERB: 'kerb_height_cm',
  WIDTH: 'effective_width_m',
} as const;

const violation = (
  attribute: EvidenceAttribute,
  valueText: string,
  validUntil: string | null = null,
): EvidenceDraft => ({
  attribute,
  status: 'CONFIRMED_VIOLATION',
  valueNum: null,
  valueText,
  validUntil,
});

function measured(
  attribute: 'SLOPE' | 'KERB' | 'WIDTH',
  m: InspectionMeasurements,
  t: Thresholds,
): EvidenceDraft | null {
  const v = m[MEASURE_FIELD[attribute]];
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return {
    attribute,
    status: byThreshold(attribute, v, t),
    valueNum: v,
    valueText: null,
    validUntil: null,
  };
}

export function defectAttribute(
  category: ReportCategory,
  severity: 1 | 2 | 3 | null | undefined,
  m: InspectionMeasurements,
  chosen?: EvidenceAttribute | null,
): EvidenceAttribute | null {
  switch (category) {
    case 'STAIRS_STEP':
      return 'STAIRS';
    case 'STEEP_SLOPE':
      return 'SLOPE';
    case 'KERB_GAP':
      return 'KERB';
    case 'SIDEWALK_DISCONTINUITY':
      return 'DISCONTINUITY';
    case 'CONSTRUCTION':
      return 'CONSTRUCTION';
    case 'RAMP_ELEVATOR_FAULT':
      return 'PASSABLE';
    case 'SIDEWALK_DAMAGE':
    case 'OBSTRUCTION':
      if (severity === 3) return 'PASSABLE';
      return typeof m.effective_width_m === 'number' ? 'WIDTH' : null;
    case 'TACTILE_PAVING':
      return 'TACTILE';
    case 'OTHER':
      return chosen ?? null;
    case 'CROSSING_SIGNAL':
    case 'REST_FACILITY':
      return null;
  }
}

export function evidenceFromInspection(
  input: InspectionEvidenceInput,
  thresholds: Thresholds,
): InspectionEvidenceResult {
  const m = input.measurements;
  if (input.result === 'NO_DEFECT') {
    const drafts: EvidenceDraft[] = [];
    for (const a of ['SLOPE', 'KERB', 'WIDTH'] as const) {
      const d = measured(a, m, thresholds);
      if (d) drafts.push(d);
    }
    if (m.stairs_present === false) {
      drafts.push({
        attribute: 'STAIRS',
        status: 'CONFIRMED_OK',
        valueNum: null,
        valueText: '계단 없음',
        validUntil: null,
      });
    }
    if (m.stairs_present === true) drafts.push(violation('STAIRS', '계단 있음'));
    if (m.passable === true) {
      drafts.push({
        attribute: 'PASSABLE',
        status: 'CONFIRMED_OK',
        valueNum: null,
        valueText: '통행 가능',
        validUntil: null,
      });
    }
    return { ok: true, drafts };
  }

  const attribute = defectAttribute(input.category, input.severity, m, input.attribute);
  if (!attribute) return { ok: true, drafts: [] };
  if (attribute === 'SLOPE' || attribute === 'KERB' || attribute === 'WIDTH') {
    const d = measured(attribute, m, thresholds);
    if (!d) return { ok: false, error: 'measurement_required', field: MEASURE_FIELD[attribute] };
    return { ok: true, drafts: [d] };
  }
  switch (attribute) {
    case 'STAIRS':
      return { ok: true, drafts: [violation('STAIRS', '계단 있음')] };
    case 'DISCONTINUITY':
      return { ok: true, drafts: [violation('DISCONTINUITY', '보도 단절')] };
    case 'CONSTRUCTION':
      return {
        ok: true,
        drafts: [violation('CONSTRUCTION', '공사 중', input.constructionUntil ?? null)],
      };
    case 'PASSABLE':
      return { ok: true, drafts: [violation('PASSABLE', '통행 불가')] };
    case 'TACTILE':
      return { ok: true, drafts: [violation('TACTILE', '점자블록 훼손 또는 없음')] };
    default:
      return { ok: true, drafts: [] };
  }
}

export function resolutionEvidence(
  attribute: EvidenceAttribute,
  m: InspectionMeasurements,
  thresholds: Thresholds,
): InspectionEvidenceResult {
  if (attribute === 'SLOPE' || attribute === 'KERB' || attribute === 'WIDTH') {
    const d = measured(attribute, m, thresholds);
    if (!d) return { ok: false, error: 'measurement_required', field: MEASURE_FIELD[attribute] };
    return { ok: true, drafts: [d] };
  }
  return {
    ok: true,
    drafts: [
      {
        attribute,
        status: 'CONFIRMED_OK',
        valueNum: null,
        valueText: '조치 후 해소 확인',
        validUntil: null,
      },
    ],
  };
}

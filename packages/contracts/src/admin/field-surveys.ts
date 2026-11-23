import { z } from 'zod';

export const FIELD_SURVEY_COLUMNS = [
  'record_id',
  'surveyed_at',
  'surveyor_code',
  'lat',
  'lng',
  'end_lat',
  'end_lng',
  'point_kind',
  'passable',
  'stairs_present',
  'step_count',
  'kerb_height_cm',
  'slope_pct',
  'cross_slope_pct',
  'effective_width_m',
  'tactile_paving',
  'surface',
  'discontinuity',
  'construction_until',
  'stop_station_id',
  'stop_has_shelter',
  'stop_has_bis_display',
  'stop_has_audio_guide',
  'stop_tactile_to_board',
  'stop_boarding_space_ok',
  'photo_ref',
  'note',
] as const;
export type FieldSurveyColumn = (typeof FIELD_SURVEY_COLUMNS)[number];

export const PointKind = z.enum(['SEGMENT', 'CROSSING', 'KERB', 'STAIRS', 'BUS_STOP']);
export const SurveyTactilePaving = z.enum(['PRESENT', 'ABSENT', 'DAMAGED']);
export const SurfaceKind = z.enum([
  'PAVED_SMOOTH',
  'PAVED_UNEVEN',
  'BLOCK_DAMAGED',
  'GRAVEL',
  'OTHER',
]);

export const FieldSurveyRow = z
  .strictObject({
    record_id: z.string().min(1).max(40),
    surveyed_at: z.iso.datetime({ offset: true }),
    surveyor_code: z.string().regex(/^S(0[1-9]|[1-9][0-9])$/),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    end_lat: z.number().min(-90).max(90).nullable(),
    end_lng: z.number().min(-180).max(180).nullable(),
    point_kind: PointKind,
    passable: z.boolean().nullable(),
    stairs_present: z.boolean().nullable(),
    step_count: z.int().min(0).max(200).nullable(),
    kerb_height_cm: z.number().min(0).max(50).nullable(),
    slope_pct: z.number().min(-30).max(30).nullable(),
    cross_slope_pct: z.number().min(-15).max(15).nullable(),
    effective_width_m: z.number().min(0).max(10).nullable(),
    tactile_paving: SurveyTactilePaving.nullable(),
    surface: SurfaceKind.nullable(),
    discontinuity: z.boolean().nullable(),
    construction_until: z.iso.date().nullable(),
    stop_station_id: z.string().max(40).nullable(),
    stop_has_shelter: z.boolean().nullable(),
    stop_has_bis_display: z.boolean().nullable(),
    stop_has_audio_guide: z.boolean().nullable(),
    stop_tactile_to_board: SurveyTactilePaving.nullable(),
    stop_boarding_space_ok: z.boolean().nullable(),
    photo_ref: z.array(z.string().max(100)).max(3),
    note: z.string().max(300).nullable(),
  })
  .meta({ id: 'FieldSurveyRow' });
export type FieldSurveyRow = z.infer<typeof FieldSurveyRow>;

export const fieldSurveyJsonSchema = () =>
  z.toJSONSchema(FieldSurveyRow, { target: 'draft-2020-12' }) as Record<string, unknown>;

export const FieldSurveyIssueCode = z.enum([
  'REQUIRED',
  'INVALID_FORMAT',
  'OUT_OF_RANGE',
  'INVALID_ENUM',
  'FUTURE_DATE',
  'CONDITIONAL_REQUIRED',
  'DUPLICATE_RECORD_ID',
  'TOO_LONG',
  'OUTSIDE_SERVICE_AREA',
  'END_POINT_INVALID',
  'MISSING_COLUMN',
  'UNIT_SUSPECT_CM',
  'UNIT_SUSPECT_M',
  'OLD_SURVEY',
  'NO_EDGE_MATCH',
  'STOP_NOT_FOUND',
  'PHOTO_NOT_IMPORTED',
]);
export type FieldSurveyIssueCode = z.infer<typeof FieldSurveyIssueCode>;

const WARNINGS = new Set<FieldSurveyIssueCode>([
  'UNIT_SUSPECT_CM',
  'UNIT_SUSPECT_M',
  'OLD_SURVEY',
  'NO_EDGE_MATCH',
  'STOP_NOT_FOUND',
  'PHOTO_NOT_IMPORTED',
]);

export const FieldSurveyIssue = z.strictObject({
  row: z.int().min(1),
  record_id: z.string().nullable(),
  column: z.string().nullable(),
  code: FieldSurveyIssueCode,
  severity: z.enum(['ERROR', 'WARNING']),
  message_key: z.string(),
});
export type FieldSurveyIssue = z.infer<typeof FieldSurveyIssue>;

export const issue = (
  row: number,
  recordId: string | null,
  column: string | null,
  code: FieldSurveyIssueCode,
): FieldSurveyIssue => ({
  row,
  record_id: recordId,
  column,
  code,
  severity: WARNINGS.has(code) ? 'WARNING' : 'ERROR',
  message_key: `survey.err.${code.toLowerCase()}`,
});

export interface ParsedFieldSurvey {
  rows: { row: number; value: FieldSurveyRow }[];
  issues: FieldSurveyIssue[];
}

const BOOL_TRUE = new Set(['true', 'y', 'yes', '1']);
const BOOL_FALSE = new Set(['false', 'n', 'no', '0']);
const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const REQUIRED_BY_KIND: Record<z.infer<typeof PointKind>, FieldSurveyColumn[]> = {
  SEGMENT: ['passable', 'stairs_present'],
  CROSSING: ['passable', 'kerb_height_cm'],
  KERB: ['kerb_height_cm'],
  STAIRS: ['stairs_present'],
  BUS_STOP: ['stop_station_id'],
};

const YEAR_MS = 365 * 24 * 3600 * 1000;

export function parseFieldSurvey(
  records: Record<string, string>[],
  opts: { now: Date },
): ParsedFieldSurvey {
  const issues: FieldSurveyIssue[] = [];
  const rows: ParsedFieldSurvey['rows'] = [];
  const header = records[0] ? Object.keys(records[0]) : [];
  const missing = FIELD_SURVEY_COLUMNS.filter(
    (c) =>
      ['record_id', 'surveyed_at', 'surveyor_code', 'lat', 'lng', 'point_kind'].includes(c) &&
      !header.includes(c),
  );
  if (records.length > 0 && missing.length > 0) {
    return { rows: [], issues: missing.map((c) => issue(1, null, c, 'MISSING_COLUMN')) };
  }
  const seen = new Set<string>();
  records.forEach((r, i) => {
    const row = i + 2;
    const rid = (r.record_id ?? '').trim() || null;
    const before = issues.length;
    const add = (column: string | null, code: FieldSurveyIssueCode) =>
      issues.push(issue(row, rid, column, code));
    const s = (c: FieldSurveyColumn) => {
      const v = (r[c] ?? '').trim();
      return v === '' ? null : v;
    };
    const num = (c: FieldSurveyColumn, min: number, max: number, int = false): number | null => {
      const v = s(c);
      if (v === null) return null;
      const n = Number(v);
      if (!Number.isFinite(n) || (int && !Number.isInteger(n))) {
        add(c, 'INVALID_FORMAT');
        return null;
      }
      if (n < min || n > max) {
        add(c, 'OUT_OF_RANGE');
        return null;
      }
      return n;
    };
    const bool = (c: FieldSurveyColumn): boolean | null => {
      const v = s(c);
      if (v === null) return null;
      const l = v.toLowerCase();
      if (BOOL_TRUE.has(l)) return true;
      if (BOOL_FALSE.has(l)) return false;
      add(c, 'INVALID_FORMAT');
      return null;
    };
    const oneOf = <T extends string>(c: FieldSurveyColumn, values: readonly T[]): T | null => {
      const v = s(c);
      if (v === null) return null;
      const up = v.toUpperCase();
      if ((values as readonly string[]).includes(up)) return up as T;
      add(c, 'INVALID_ENUM');
      return null;
    };

    if (!rid) add('record_id', 'REQUIRED');
    else if (rid.length > 40) add('record_id', 'TOO_LONG');
    else if (seen.has(rid)) add('record_id', 'DUPLICATE_RECORD_ID');
    if (rid) seen.add(rid);

    const surveyedRaw = s('surveyed_at');
    let surveyedAt: string | null = null;
    if (!surveyedRaw) add('surveyed_at', 'REQUIRED');
    else if (!ISO_OFFSET.test(surveyedRaw) || Number.isNaN(Date.parse(surveyedRaw)))
      add('surveyed_at', 'INVALID_FORMAT');
    else {
      const t = Date.parse(surveyedRaw);
      if (t > opts.now.getTime()) add('surveyed_at', 'FUTURE_DATE');
      else {
        if (opts.now.getTime() - t > YEAR_MS) add('surveyed_at', 'OLD_SURVEY');
        surveyedAt = surveyedRaw;
      }
    }
    const surveyor = s('surveyor_code');
    if (!surveyor) add('surveyor_code', 'REQUIRED');
    else if (!/^S(0[1-9]|[1-9][0-9])$/.test(surveyor)) add('surveyor_code', 'INVALID_FORMAT');

    const lat = s('lat') === null ? (add('lat', 'REQUIRED'), null) : num('lat', 33, 39);
    const lng = s('lng') === null ? (add('lng', 'REQUIRED'), null) : num('lng', 124, 132);
    const endLat = num('end_lat', 33, 39);
    const endLng = num('end_lng', 124, 132);
    if ((s('end_lat') === null) !== (s('end_lng') === null)) add('end_lat', 'REQUIRED');

    const kind = s('point_kind')
      ? oneOf('point_kind', PointKind.options)
      : (add('point_kind', 'REQUIRED'), null);
    const passable = bool('passable');
    const stairs = bool('stairs_present');
    const stepCount = num('step_count', 0, 200, true);
    const kerb = num('kerb_height_cm', 0, 50);
    const slope = num('slope_pct', -30, 30);
    const crossSlope = num('cross_slope_pct', -15, 15);
    const width = num('effective_width_m', 0, 10);
    const tactile = oneOf('tactile_paving', SurveyTactilePaving.options);
    const surface = oneOf('surface', SurfaceKind.options);
    const discontinuity = bool('discontinuity');
    const untilRaw = s('construction_until');
    let until: string | null = null;
    if (untilRaw) {
      if (!ISO_DATE.test(untilRaw) || Number.isNaN(Date.parse(`${untilRaw}T00:00:00Z`)))
        add('construction_until', 'INVALID_FORMAT');
      else until = untilRaw;
    }
    const stop = s('stop_station_id');
    if (stop && stop.length > 40) add('stop_station_id', 'TOO_LONG');
    const photos = (s('photo_ref') ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    if (photos.length > 3) add('photo_ref', 'OUT_OF_RANGE');
    const note = s('note');
    if (note && note.length > 300) add('note', 'TOO_LONG');

    if (kind) {
      for (const c of REQUIRED_BY_KIND[kind]) if (s(c) === null) add(c, 'CONDITIONAL_REQUIRED');
    }
    if (kerb !== null && kerb > 0 && kerb < 1) add('kerb_height_cm', 'UNIT_SUSPECT_CM');
    if (width !== null && width > 5) add('effective_width_m', 'UNIT_SUSPECT_M');
    if (photos.length > 0 && photos.length <= 3) add('photo_ref', 'PHOTO_NOT_IMPORTED');

    const hasError = issues.slice(before).some((x) => x.severity === 'ERROR');
    if (hasError || !rid || !surveyedAt || !surveyor || lat === null || lng === null || !kind)
      return;
    const value: FieldSurveyRow = {
      record_id: rid,
      surveyed_at: surveyedAt,
      surveyor_code: surveyor,
      lat,
      lng,
      end_lat: endLat,
      end_lng: endLng,
      point_kind: kind,
      passable,
      stairs_present: stairs,
      step_count: stepCount,
      kerb_height_cm: kerb,
      slope_pct: slope,
      cross_slope_pct: crossSlope,
      effective_width_m: width,
      tactile_paving: tactile,
      surface,
      discontinuity,
      construction_until: until,
      stop_station_id: stop,
      stop_has_shelter: bool('stop_has_shelter'),
      stop_has_bis_display: bool('stop_has_bis_display'),
      stop_has_audio_guide: bool('stop_has_audio_guide'),
      stop_tactile_to_board: oneOf('stop_tactile_to_board', SurveyTactilePaving.options),
      stop_boarding_space_ok: bool('stop_boarding_space_ok'),
      photo_ref: photos,
      note,
    };
    if (issues.slice(before).some((x) => x.severity === 'ERROR')) return;
    rows.push({ row, value: FieldSurveyRow.parse(value) });
  });
  return { rows, issues };
}

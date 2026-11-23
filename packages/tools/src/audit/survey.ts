import type { LngLat } from './geo.ts';

export const EVIDENCE_VALID_MONTHS = 12;

export interface SurveySegment {
  id: string;
  line: LngLat[];
  surveyedDate: string;
  validUntil: string;
  passable: boolean | null;
  stairs: boolean | null;
  slopePct: number | null;
  kerbCm: number | null;
  widthM: number | null;
  discontinuity: boolean | null;
  constructionUntil: string | null;
}

export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (!head) return [];
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

export function geojsonRecords(text: string): Record<string, string>[] {
  const fc = JSON.parse(text) as {
    features?: {
      geometry?: { type?: string; coordinates?: unknown };
      properties?: Record<string, unknown>;
    }[];
  };
  return (fc.features ?? []).map((f) => {
    const props = Object.fromEntries(
      Object.entries(f.properties ?? {}).map(([k, v]) => [
        k,
        v === null || v === undefined ? '' : String(v),
      ]),
    );
    const c = f.geometry?.type === 'Point' ? (f.geometry.coordinates as unknown[]) : null;
    if (c && typeof c[0] === 'number' && typeof c[1] === 'number') {
      props.lng = String(c[0]);
      props.lat = String(c[1]);
    }
    return props;
  });
}

const bool = (v: string | undefined): boolean | null =>
  v === 'true' ? true : v === 'false' ? false : null;
const num = (v: string | undefined): number | null =>
  v === undefined || v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const kstDate = (iso: string) =>
  new Date(Date.parse(iso) + 9 * 3600 * 1000).toISOString().slice(0, 10);
const addMonths = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};

export function surveySegments(records: Record<string, string>[]): {
  segments: SurveySegment[];
  skipped: number;
} {
  const segments: SurveySegment[] = [];
  let skipped = 0;
  for (const r of records) {
    const lat = num(r.lat);
    const lng = num(r.lng);
    const elat = num(r.end_lat);
    const elng = num(r.end_lng);
    if (
      r.point_kind !== 'SEGMENT' ||
      lat === null ||
      lng === null ||
      elat === null ||
      elng === null ||
      !r.surveyed_at
    ) {
      skipped += 1;
      continue;
    }
    const surveyedDate = kstDate(r.surveyed_at);
    segments.push({
      id: r.record_id ?? `row-${segments.length + 1}`,
      line: [
        [lng, lat],
        [elng, elat],
      ],
      surveyedDate,
      validUntil: addMonths(surveyedDate, EVIDENCE_VALID_MONTHS),
      passable: bool(r.passable),
      stairs: bool(r.stairs_present),
      slopePct: num(r.slope_pct),
      kerbCm: num(r.kerb_height_cm),
      widthM: num(r.effective_width_m),
      discontinuity: bool(r.discontinuity),
      constructionUntil: r.construction_until ? r.construction_until.slice(0, 10) : null,
    });
  }
  return { segments, skipped };
}

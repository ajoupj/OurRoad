import { createHash } from 'node:crypto';

export type SidewalkShape = 'AREA' | 'LINE';

export interface SidewalkFeature {
  row: number;
  ref: string;
  shape: SidewalkShape;
  wkt: string;
  widthM: number | null;
  material: string | null;
  surface: 'GRAVEL' | null;
}

export type SidewalkRejectReason =
  | 'no-geometry'
  | 'bad-geometry'
  | 'unsupported-geometry'
  | 'bad-width'
  | 'unknown-srid'
  | 'mixed-srid';

export interface SidewalkRowError {
  row: number;
  reason: SidewalkRejectReason;
}

export interface SidewalkParseResult {
  features: SidewalkFeature[];
  errors: SidewalkRowError[];
  srid: number | null;
  sridDetected: boolean;
  duplicates: number;
}

export const SIDEWALK_COLS = {
  id: ['UFID', 'GID', 'ID', 'id', 'fid'],
  geom: ['GEOM', 'WKT', 'GEOMETRY', 'geometry', 'the_geom', '지오메트리'],
  width: ['FCLT_WDTH', 'WIDT', 'WIDTH', '시설폭', '폭', '너비'],
  material: ['FCLT_QOMA', 'QUAL', '시설재질', '포장재질', '재질'],
} as const;

const first = (r: Record<string, string>, names: readonly string[]) => {
  for (const n of names) {
    const v = r[n];
    if (v !== undefined && v.trim() !== '') return v.trim();
  }
  return undefined;
};

export function missingSidewalkColumns(columns: string[]): string[] {
  const have = new Set(columns);
  return SIDEWALK_COLS.geom.some((c) => have.has(c)) ? [] : ['GEOM'];
}

type Pt = [number, number];
type Nested = Pt[] | Pt[][] | Pt[][][];

export interface ParsedGeometry {
  type: 'LINESTRING' | 'MULTILINESTRING' | 'POLYGON' | 'MULTIPOLYGON';
  coords: Nested;
}

const DEPTH = { LINESTRING: 1, MULTILINESTRING: 2, POLYGON: 2, MULTIPOLYGON: 3 } as const;

export function parseWkt(raw: string): ParsedGeometry | 'unsupported' | null {
  const m = /^\s*([A-Za-z]+)\s*(?:ZM|Z|M)?\s*(\(.*\))\s*$/s.exec(raw);
  if (!m) return null;
  const type = m[1]!.toUpperCase();
  if (!(type in DEPTH)) return 'unsupported';
  const body = m[2]!;
  let i = 0;
  const parseList = (): unknown[] | null => {
    if (body[i] !== '(') return null;
    i++;
    const items: unknown[] = [];
    for (;;) {
      while (body[i] === ' ' || body[i] === '\n' || body[i] === '\r' || body[i] === '\t') i++;
      if (body[i] === '(') {
        const sub = parseList();
        if (!sub) return null;
        items.push(sub);
      } else {
        const start = i;
        while (i < body.length && body[i] !== ',' && body[i] !== ')') i++;
        const nums = body.slice(start, i).trim().split(/\s+/).map(Number);
        if (nums.length < 2 || nums.slice(0, 2).some((n) => !Number.isFinite(n))) return null;
        items.push([nums[0]!, nums[1]!] as Pt);
      }
      while (body[i] === ' ' || body[i] === '\n' || body[i] === '\r' || body[i] === '\t') i++;
      if (body[i] === ',') {
        i++;
        continue;
      }
      if (body[i] === ')') {
        i++;
        return items;
      }
      return null;
    }
  };
  const list = parseList();
  if (!list || body.slice(i).trim() !== '') return null;
  const t = type as ParsedGeometry['type'];
  const depthOf = (x: unknown): number =>
    Array.isArray(x) && typeof x[0] === 'number' ? 0 : Array.isArray(x) ? 1 + depthOf(x[0]) : -1;
  if (depthOf(list) !== DEPTH[t]) return null;
  const ok = (line: Pt[]) => line.length >= 2;
  const ringOk = (ring: Pt[]) => ring.length >= 4 && closed(ring);
  if (t === 'LINESTRING' && !ok(list as Pt[])) return null;
  if (t === 'MULTILINESTRING' && !(list as Pt[][]).every(ok)) return null;
  if (t === 'POLYGON' && !(list as Pt[][]).every(ringOk)) return null;
  if (t === 'MULTIPOLYGON' && !(list as Pt[][][]).every((p) => p.length > 0 && p.every(ringOk)))
    return null;
  return { type: t, coords: list as Nested };
}

const closed = (line: Pt[]) => {
  const a = line[0]!;
  const b = line[line.length - 1]!;
  return a[0] === b[0] && a[1] === b[1];
};

const fmtPts = (pts: Pt[]) => `(${pts.map((p) => `${p[0]} ${p[1]}`).join(', ')})`;

export function toShape(g: ParsedGeometry): { shape: SidewalkShape; wkt: string } {
  switch (g.type) {
    case 'LINESTRING': {
      const line = g.coords as Pt[];
      if (line.length >= 4 && closed(line))
        return { shape: 'AREA', wkt: `POLYGON(${fmtPts(line)})` };
      return { shape: 'LINE', wkt: `LINESTRING${fmtPts(line)}` };
    }
    case 'MULTILINESTRING': {
      const lines = g.coords as Pt[][];
      if (lines.every((l) => l.length >= 4 && closed(l)))
        return {
          shape: 'AREA',
          wkt: `MULTIPOLYGON(${lines.map((l) => `(${fmtPts(l)})`).join(', ')})`,
        };
      return { shape: 'LINE', wkt: `MULTILINESTRING(${lines.map(fmtPts).join(', ')})` };
    }
    case 'POLYGON':
      return { shape: 'AREA', wkt: `POLYGON(${(g.coords as Pt[][]).map(fmtPts).join(', ')})` };
    case 'MULTIPOLYGON':
      return {
        shape: 'AREA',
        wkt: `MULTIPOLYGON(${(g.coords as Pt[][][]).map((p) => `(${p.map(fmtPts).join(', ')})`).join(', ')})`,
      };
  }
}

const firstPoint = (g: ParsedGeometry): Pt => {
  let x: unknown = g.coords;
  while (Array.isArray(x) && Array.isArray(x[0])) x = x[0];
  return x as Pt;
};

export function detectSrid([x, y]: Pt): number | null {
  if (x >= 124 && x <= 132 && y >= 33 && y <= 39) return 4326;
  if (x >= 13_700_000 && x <= 14_800_000 && y >= 3_850_000 && y <= 4_750_000) return 3857;
  if (x >= 700_000 && x <= 1_400_000 && y >= 1_400_000 && y <= 2_300_000) return 5179;
  return null;
}

const UNPAVED = /비포장|자갈|흙|토사|마사|쇄석|잔디/;

export function surfaceOf(material: string | null): 'GRAVEL' | null {
  return material && UNPAVED.test(material) ? 'GRAVEL' : null;
}

export function widthOf(raw: string | undefined): number | null | 'bad' {
  if (raw === undefined || raw.trim() === '') return null;
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || n < 0 || n > 50) return 'bad';
  return n === 0 ? null : n;
}

const MATERIAL_UNKNOWN = new Set(['미분류', '기타', '-', '없음']);

export function parseSidewalks(
  records: Record<string, string>[],
  opts: { firstRow?: number; srid?: number | null } = {},
): SidewalkParseResult {
  const firstRow = opts.firstRow ?? 2;
  const features: SidewalkFeature[] = [];
  const errors: SidewalkRowError[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  let srid: number | null = opts.srid ?? null;
  const sridDetected = !opts.srid;
  records.forEach((r, i) => {
    const row = i + firstRow;
    const wktRaw = first(r, SIDEWALK_COLS.geom);
    if (!wktRaw) return errors.push({ row, reason: 'no-geometry' });
    const g = parseWkt(wktRaw);
    if (g === 'unsupported') return errors.push({ row, reason: 'unsupported-geometry' });
    if (!g) return errors.push({ row, reason: 'bad-geometry' });
    if (sridDetected) {
      const d = detectSrid(firstPoint(g));
      if (d === null) return errors.push({ row, reason: 'unknown-srid' });
      if (srid === null) srid = d;
      else if (d !== srid) return errors.push({ row, reason: 'mixed-srid' });
    }
    const width = widthOf(first(r, SIDEWALK_COLS.width));
    if (width === 'bad') return errors.push({ row, reason: 'bad-width' });
    const materialRaw = first(r, SIDEWALK_COLS.material) ?? null;
    const material = materialRaw && !MATERIAL_UNKNOWN.has(materialRaw) ? materialRaw : null;
    const { shape, wkt } = toShape(g);
    const ref =
      first(r, SIDEWALK_COLS.id) ?? createHash('sha256').update(wkt).digest('hex').slice(0, 16);
    if (seen.has(ref)) {
      duplicates += 1;
      return;
    }
    seen.add(ref);
    features.push({
      row,
      ref: ref.slice(0, 80),
      shape,
      wkt,
      widthM: width,
      material,
      surface: surfaceOf(material),
    });
  });
  return { features, errors, srid, sridDetected, duplicates };
}

interface GeoJsonGeometry {
  type: string;
  coordinates: unknown;
}

const ptsWkt = (pts: unknown): string | null => {
  if (!Array.isArray(pts)) return null;
  const out: string[] = [];
  for (const p of pts) {
    if (!Array.isArray(p) || typeof p[0] !== 'number' || typeof p[1] !== 'number') return null;
    out.push(`${p[0]} ${p[1]}`);
  }
  return `(${out.join(', ')})`;
};
const listWkt = (xs: unknown, f: (x: unknown) => string | null): string | null => {
  if (!Array.isArray(xs)) return null;
  const parts = xs.map(f);
  return parts.every((p): p is string => p !== null) ? `(${parts.join(', ')})` : null;
};

export function geojsonToWkt(g: GeoJsonGeometry | null | undefined): string | null {
  if (!g || typeof g.type !== 'string') return null;
  const c = g.coordinates;
  switch (g.type) {
    case 'LineString': {
      const s = ptsWkt(c);
      return s && `LINESTRING${s}`;
    }
    case 'MultiLineString': {
      const s = listWkt(c, ptsWkt);
      return s && `MULTILINESTRING${s}`;
    }
    case 'Polygon': {
      const s = listWkt(c, ptsWkt);
      return s && `POLYGON${s}`;
    }
    case 'MultiPolygon': {
      const s = listWkt(c, (p) => listWkt(p, ptsWkt));
      return s && `MULTIPOLYGON${s}`;
    }
    default:
      return `${g.type.toUpperCase()}()`;
  }
}

export function geojsonRecords(text: string): Record<string, string>[] {
  const fc = JSON.parse(text) as { type?: string; features?: unknown[] };
  if (fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) return [];
  return fc.features.map((f) => {
    const feat = (f ?? {}) as { properties?: Record<string, unknown>; geometry?: GeoJsonGeometry };
    const props = Object.fromEntries(
      Object.entries(feat.properties ?? {}).map(([k, v]) => [
        k.trim(),
        v === null || v === undefined ? '' : String(v).trim(),
      ]),
    );
    const wkt = geojsonToWkt(feat.geometry);
    return { ...props, GEOM: wkt ?? '' };
  });
}

export function sidewalkChecksum(
  regionCode: string,
  sourceKey: string,
  srid: number,
  observedAt: string,
  features: SidewalkFeature[],
  rule: { toleranceM: number; roadToleranceM: number },
): string {
  const sorted = [...features]
    .map(({ row: _row, ...rest }) => rest)
    .sort((a, b) => a.ref.localeCompare(b.ref));
  return createHash('sha256')
    .update(
      JSON.stringify([
        regionCode,
        sourceKey,
        srid,
        observedAt,
        sorted,
        [rule.toleranceM, rule.roadToleranceM],
      ]),
    )
    .digest('hex');
}

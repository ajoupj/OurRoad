import { createHash } from 'node:crypto';
import { isoDate } from '../facilities/normalize.ts';

export type OverpassAccess = 'STEP_FREE' | 'STAIRS_ONLY' | 'UNKNOWN';

export interface OverpassRecord {
  row: number;
  ref: string;
  name: string;
  lat: number;
  lng: number;
  access: OverpassAccess;
  facilities: string;
  lengthM: number | null;
  observedAt: string;
}

export type OverpassRejectReason = 'no-name' | 'no-coordinates' | 'bad-coordinates' | 'no-date';

export interface OverpassParse {
  records: OverpassRecord[];
  errors: { row: number; reason: OverpassRejectReason; column: string }[];
  duplicates: number;
}

export const OVERPASS_REQUIRED_COLUMNS = ['육교명', '위도', '경도'] as const;

export function missingOverpassColumns(columns: string[]): string[] {
  const have = new Set(columns);
  return OVERPASS_REQUIRED_COLUMNS.filter((c) => !have.has(c));
}

const LIFT = /(경사로|엘리베이터|승강기|리프트)/;

export function overpassAccess(
  installed: string | undefined,
  kinds: string | undefined,
): OverpassAccess {
  const k = (kinds ?? '').replace(/\s+/g, '');
  const y = (installed ?? '').trim().toUpperCase();
  if (LIFT.test(k)) return 'STEP_FREE';
  if (y === 'N' || k !== '') return 'STAIRS_ONLY';
  return 'UNKNOWN';
}

export function parseOverpasses(
  records: Record<string, string>[],
  opts: { firstRow?: number; defaultObservedAt?: string | null } = {},
): OverpassParse {
  const out: OverpassParse = { records: [], errors: [], duplicates: 0 };
  const seen = new Set<string>();
  const firstRow = opts.firstRow ?? 2;
  records.forEach((r, i) => {
    const row = i + firstRow;
    const name = (r['육교명'] ?? '').trim();
    if (!name) return void out.errors.push({ row, reason: 'no-name', column: '육교명' });
    const latRaw = (r['위도'] ?? '').trim();
    const lngRaw = (r['경도'] ?? '').trim();
    if (!latRaw || !lngRaw)
      return void out.errors.push({ row, reason: 'no-coordinates', column: '위도' });
    const lat = Number(latRaw);
    const lng = Number(lngRaw);
    if (!(lat >= 33 && lat <= 39 && lng >= 124 && lng <= 132))
      return void out.errors.push({ row, reason: 'bad-coordinates', column: '위도' });
    const observedAt = isoDate(r['데이터기준일자']) ?? opts.defaultObservedAt ?? null;
    if (!observedAt)
      return void out.errors.push({ row, reason: 'no-date', column: '데이터기준일자' });
    const ref = createHash('sha256')
      .update([name, lat.toFixed(6), lng.toFixed(6)].join('|'))
      .digest('hex')
      .slice(0, 16);
    if (seen.has(ref)) {
      out.duplicates += 1;
      return;
    }
    seen.add(ref);
    const len = Number((r['육교연장'] ?? '').trim());
    out.records.push({
      row,
      ref,
      name: name.slice(0, 80),
      lat,
      lng,
      access: overpassAccess(r['장애인편의시설설치여부'], r['장애인편의시설종류']),
      facilities: (r['장애인편의시설종류'] ?? '').trim().slice(0, 40),
      lengthM: Number.isFinite(len) && len > 0 ? len : null,
      observedAt,
    });
  });
  return out;
}

const PEDESTRIAN = new Set(['footway', 'path', 'pedestrian', 'steps', 'corridor', 'living_street']);

export function pedestrianBridgeWayIds(text: string): number[] {
  return pedestrianBridges(text).map((b) => b.id);
}

export function pedestrianBridges(text: string): { id: number; name: string | null }[] {
  const v = JSON.parse(text) as {
    elements?: { type?: string; id?: number; tags?: Record<string, string> }[];
    features?: { id?: string | number; properties?: Record<string, unknown> | null }[];
  };
  const ids = new Map<number, string | null>();
  const take = (id: number, tags: Record<string, unknown>) => {
    const b = tags.bridge;
    const hw = tags.highway;
    if (typeof b === 'string' && b !== 'no' && typeof hw === 'string' && PEDESTRIAN.has(hw)) {
      const n = tags['bridge:name'] ?? tags.name;
      ids.set(id, typeof n === 'string' && n.trim() ? n.trim().slice(0, 60) : null);
    }
  };
  for (const e of v.elements ?? []) {
    if (e.type === 'way' && typeof e.id === 'number' && e.tags) take(e.id, e.tags);
  }
  for (const f of v.features ?? []) {
    const p = f.properties ?? {};
    const raw = typeof p['@id'] === 'string' ? p['@id'] : typeof f.id === 'string' ? f.id : '';
    const m = /^way\/(\d+)$/.exec(raw);
    if (m) take(Number(m[1]), p);
  }
  return [...ids.entries()].sort((a, b) => a[0] - b[0]).map(([id, name]) => ({ id, name }));
}

export function parseManualWays(text: string): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.lastIndexOf(',');
    if (i < 0) continue;
    const name = line.slice(0, i).trim().replace(/^"|"$/g, '');
    const m = /^(?:way\/)?(\d{1,12})$/.exec(line.slice(i + 1).trim());
    if (!name || !m) continue;
    (out[name] ??= []).push(Number(m[1]));
  }
  for (const k of Object.keys(out)) out[k] = [...new Set(out[k])].sort((a, b) => a - b);
  return out;
}

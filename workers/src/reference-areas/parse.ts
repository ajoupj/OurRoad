import { createHash } from 'node:crypto';
import type { ReferenceAreaKind } from '@modu/contracts';
import { isoDate } from '../facilities/normalize.ts';

export const ZONE_RADIUS_M = 300;

export interface AreaRecord {
  kind: ReferenceAreaKind;
  ref: string;
  name: string;
  polygon: string | null;
  point: { lat: number; lng: number } | null;
  stats: Record<string, number>;
  observedAt: string | null;
}

const hash = (parts: (string | number)[]) =>
  createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16);
const clip = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v));
const inKorea = (lat: number, lng: number) => lat >= 33 && lat <= 39 && lng >= 124 && lng <= 132;

function geoType(text: string): string {
  try {
    return (JSON.parse(text) as { type?: string }).type ?? '';
  } catch {
    return '';
  }
}

export function parseAccidentZones(text: string): AreaRecord[] {
  const v = JSON.parse(text) as Record<string, Record<string, unknown>[] | undefined>;
  const bySpot = new Map<string, AreaRecord & { year: number }>();
  const groups: [string, ReferenceAreaKind][] = [
    ['oldman', 'ACCIDENT_ELDERLY'],
    ['child', 'ACCIDENT_CHILD'],
  ];
  for (const [key, kind] of groups) {
    for (const r of v[key] ?? []) {
      const geom = typeof r.geom_json === 'string' ? r.geom_json : null;
      if (!geom) continue;
      if (!['Polygon', 'MultiPolygon'].includes(geoType(geom))) continue;
      const y = num(r.search_year);
      const year = Number.isInteger(y) && y > 2000 ? y : 0;
      const name =
        clip(String(r.spot_nm ?? '').replace(/^경기도\s*수원시\s*/, ''), 80) || '사고다발지역';
      const spot = String(r.spot_cd ?? r.afos_fid ?? hash([name, geom.length]));
      const k = `${kind}:${spot}`;
      const add = {
        accidents: num(r.occrrnc_cnt) || 0,
        casualties: num(r.caslt_cnt) || 0,
        deaths: num(r.dth_dnv_cnt) || 0,
      };
      const prev = bySpot.get(k);
      if (!prev) {
        bySpot.set(k, {
          kind,
          ref: `accident:${k}`,
          name,
          polygon: geom,
          point: null,
          stats: { ...add, first_year: year, last_year: year },
          observedAt: year ? `${year}-12-31` : null,
          year,
        });
        continue;
      }
      prev.stats.accidents! += add.accidents;
      prev.stats.casualties! += add.casualties;
      prev.stats.deaths! += add.deaths;
      prev.stats.first_year = Math.min(prev.stats.first_year!, year);
      prev.stats.last_year = Math.max(prev.stats.last_year!, year);
      if (year >= prev.year) {
        prev.year = year;
        prev.polygon = geom;
        prev.name = name;
        prev.observedAt = year ? `${year}-12-31` : prev.observedAt;
      }
    }
  }
  return [...bySpot.values()].map(({ year: _y, ...r }) => r);
}

export function parseElderlyDisabledZones(records: Record<string, string>[]): AreaRecord[] {
  const out: AreaRecord[] = [];
  for (const r of records) {
    const code = (r['장소유형코드'] ?? '').trim();
    const kind: ReferenceAreaKind | null =
      code === '1' ? 'ZONE_ELDERLY' : code === '2' ? 'ZONE_DISABLED' : null;
    const lat = Number(r['위도']);
    const lng = Number(r['경도']);
    const name = clip(r['대상시설명'] ?? '', 80);
    if (!kind || !name || !inKorea(lat, lng)) continue;
    out.push({
      kind,
      ref: `zone:${hash([kind, name, lat.toFixed(6), lng.toFixed(6)])}`,
      name,
      polygon: null,
      point: { lat, lng },
      stats: {},
      observedAt: isoDate(r['데이터기준일자']),
    });
  }
  return out;
}

export function parseChildZones(records: Record<string, string>[]): AreaRecord[] {
  const out: AreaRecord[] = [];
  const seen = new Set<string>();
  for (const r of records) {
    const lat = Number(r['위도']);
    const lng = Number(r['경도']);
    const name = clip((r['대상시설명'] ?? '').replace(/-\d+구간$/, ''), 80);
    if (!name || !inKorea(lat, lng)) continue;
    const ref = `zone:${hash(['ZONE_CHILD', name, lat.toFixed(6), lng.toFixed(6)])}`;
    if (seen.has(ref)) continue;
    seen.add(ref);
    out.push({
      kind: 'ZONE_CHILD',
      ref,
      name,
      polygon: null,
      point: { lat, lng },
      stats: {},
      observedAt: isoDate(r['데이터기준일자']),
    });
  }
  return out;
}

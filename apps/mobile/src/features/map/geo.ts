import { t, tSpeech } from '@modu/copy';

export interface Point {
  lat: number;
  lng: number;
}

export function mapCenterFromParams(lat?: string, lng?: string): Point | undefined {
  if (typeof lat !== 'string' || typeof lng !== 'string' || !lat.trim() || !lng.trim()) return;
  const point = { lat: Number(lat), lng: Number(lng) };
  if (Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180) return point;
}

export function mapCenterParams(point?: Point): { centerLat?: string; centerLng?: string } {
  return point ? { centerLat: String(point.lat), centerLng: String(point.lng) } : {};
}

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceM(a: Point, b: Point): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

export function direction(from: Point, to: Point): (typeof DIRS)[number] | 'HERE' {
  if (distanceM(from, to) < 10) return 'HERE';
  const y = Math.sin(rad(to.lng - from.lng)) * Math.cos(rad(to.lat));
  const x =
    Math.cos(rad(from.lat)) * Math.sin(rad(to.lat)) -
    Math.sin(rad(from.lat)) * Math.cos(rad(to.lat)) * Math.cos(rad(to.lng - from.lng));
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return DIRS[Math.round(deg / 45) % 8]!;
}

export function distanceText(m: number): { screen: string; speech: string } {
  if (m < 1000) {
    const v = Math.max(10, Math.round(m / 10) * 10);
    return { screen: t('map.dist.m', { v }), speech: tSpeech('map.dist.m', { v }) };
  }
  const v = (Math.round(m / 100) / 10).toFixed(1).replace(/\.0$/, '');
  return { screen: t('map.dist.km', { v }), speech: tSpeech('map.dist.km', { v }) };
}

export function rowParts(name: string, from: Point, to: Point, meters?: number) {
  const d = direction(from, to);
  const dir = t(`map.dir.${d}`);
  if (d === 'HERE') return { name, meta: { screen: dir, speech: dir }, speech: `${name}, ${dir}` };
  const dist = distanceText(meters ?? distanceM(from, to));
  return {
    name,
    meta: { screen: `${dir} ${dist.screen}`, speech: `${dir} ${dist.speech}` },
    speech: tSpeech('map.list.row', { name, dir, dist: dist.speech }),
  };
}

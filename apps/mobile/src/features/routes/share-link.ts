import { t } from '@modu/copy';
import { Platform } from 'react-native';

export const SHARE_ORIGIN = 'https://ourroad.life';
const MAX_NAME = 60;

function origin(): string {
  if (Platform.OS === 'web') {
    const loc = globalThis.location;
    const loopback = /(?:^|\.)localhost$|^127\.|^\[::1\]$/;
    if (loc && /^https?:$/.test(loc.protocol) && !loopback.test(loc.hostname)) return loc.origin;
  }
  return SHARE_ORIGIN;
}

const round = (v: number) => Math.round(v * 1e5) / 1e5;

export function shareLink(place: { name: string; lat: number; lng: number }): string {
  const q = new URLSearchParams({
    lat: String(round(place.lat)),
    lng: String(round(place.lng)),
    name: place.name.slice(0, MAX_NAME),
  });
  return `${origin()}/go?${q.toString()}`;
}

export function shareMessage(place: { name: string; lat: number; lng: number }): string {
  return `${t('share.message', { place: place.name })}\n${shareLink(place)}`;
}

export interface SharedPlace {
  name: string;
  lat: number;
  lng: number;
}

type SharedQuery = Partial<Record<'lat' | 'lng' | 'name', string | readonly string[]>>;

export function parseShared(p: SharedQuery): SharedPlace | null {
  if (typeof p.lat !== 'string' || typeof p.lng !== 'string' || typeof p.name !== 'string') {
    return null;
  }
  if (!p.lat.trim() || !p.lng.trim()) return null;
  const lat = Number(p.lat);
  const lng = Number(p.lng);
  const name = p.name.trim();
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (name.length === 0 || name.length > MAX_NAME) return null;
  return { name, lat, lng };
}

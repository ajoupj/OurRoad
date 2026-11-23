import type { WalkRoute } from '@modu/contracts';
import type { NavFix, TrackingResult } from '../../platform/location.ts';

export const PRACTICE_SPEED_MPS = 3;
export const PRACTICE_TICK_MS = 1000;
const PRACTICE_ACCURACY_M = 5;

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;
function meters(a: [number, number], b: [number, number]): number {
  const [lng1, lat1] = a;
  const [lng2, lat2] = b;
  const x = rad(lng2 - lng1) * Math.cos(rad((lat1 + lat2) / 2));
  const y = rad(lat2 - lat1);
  return Math.hypot(x, y) * R;
}

export function pointAlong(
  coords: readonly [number, number][],
  d: number,
): { lat: number; lng: number } {
  let left = Math.max(0, d);
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const seg = meters(a, b);
    if (left <= seg || i === coords.length - 1) {
      const k = seg > 0 ? Math.min(1, left / seg) : 1;
      return { lng: a[0] + (b[0] - a[0]) * k, lat: a[1] + (b[1] - a[1]) * k };
    }
    left -= seg;
  }
  const last = coords[coords.length - 1]!;
  return { lng: last[0], lat: last[1] };
}

export interface PracticeClock {
  now(): number;
  every(fn: () => void, ms: number): unknown;
  cancel(h: unknown): void;
}

const realClock: PracticeClock = {
  now: () => Date.now(),
  every: (fn, ms) => setInterval(fn, ms),
  cancel: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};

export async function startPracticeTracking(
  route: WalkRoute,
  onFix: (fix: NavFix) => void,
  clock: PracticeClock = realClock,
): Promise<TrackingResult> {
  const coords = route.geometry.coordinates as [number, number][];
  let d = 0;
  const emit = () => {
    const p = pointAlong(coords, d);
    onFix({ lat: p.lat, lng: p.lng, accuracy_m: PRACTICE_ACCURACY_M, t: clock.now() });
  };
  const h = clock.every(() => {
    emit();
    d += (PRACTICE_SPEED_MPS * PRACTICE_TICK_MS) / 1000;
  }, PRACTICE_TICK_MS);
  return {
    status: 'ok',
    mode: 'foreground',
    stop: async () => clock.cancel(h),
  };
}

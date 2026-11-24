import type { ArrivalStatus, BusWatchState } from '@modu/contracts';

export const BUS_STALE_REPEAT_MS = 5 * 60_000;
export const BUS_RECOVER_OK_STREAK = 3;

export interface BusArrivalView {
  plate_no: string | null;
  predict_min: number | null;
  remaining_stops: number | null;
  low_floor: boolean | null;
  stable: boolean;
}

export interface BusWatch {
  state: BusWatchState | null;
  plate: string | null;
  remaining: number | null;
  announced: string[];
  okStreak: number;
  lastStaleAlertAt: number | null;
  lastInputAt: number | null;
}

export type BusWatchEvent =
  | { type: 'EVT-BUS-APPROACH'; plate: string | null; low_floor: boolean | null }
  | { type: 'EVT-BUS-STALE' }
  | { type: 'EVT-BUS-PASSED' }
  | { type: 'EVT-BUS-RECOVERED' };

export const initialBusWatch = (): BusWatch => ({
  state: null,
  plate: null,
  remaining: null,
  announced: [],
  okStreak: 0,
  lastStaleAlertAt: null,
  lastInputAt: null,
});

export interface BusInput {
  at: number;
  status: ArrivalStatus;
  first: BusArrivalView | null;
}

const done = (s: BusWatchState | null) => s === 'BOARDED' || s === 'ENDED';

function staleAlert(w: BusWatch, at: number, events: BusWatchEvent[]): number | null {
  if (w.lastStaleAlertAt === null || at - w.lastStaleAlertAt >= BUS_STALE_REPEAT_MS) {
    events.push({ type: 'EVT-BUS-STALE' });
    return at;
  }
  return w.lastStaleAlertAt;
}

export function stepBusWatch(
  w: BusWatch,
  input: BusInput,
): { next: BusWatch; events: BusWatchEvent[] } {
  const events: BusWatchEvent[] = [];
  if (done(w.state)) return { next: w, events };
  const base = { ...w, lastInputAt: input.at };

  if (
    input.status === 'STALE' ||
    input.status === 'SOURCE_ERROR' ||
    input.status === 'NO_SERVICE'
  ) {
    const to: BusWatchState = input.status === 'STALE' ? 'STALE' : 'SOURCE_ERROR';
    const entering = w.state !== to;
    return {
      next: {
        ...base,
        state: to,
        okStreak: 0,
        lastStaleAlertAt: entering ? staleAlert(w, input.at, events) : w.lastStaleAlertAt,
      },
      events,
    };
  }

  if (w.state === 'STALE' || w.state === 'SOURCE_ERROR') {
    const streak = w.okStreak + 1;
    if (streak < BUS_RECOVER_OK_STREAK) return { next: { ...base, okStreak: streak }, events };
    events.push({ type: 'EVT-BUS-RECOVERED' });
    return {
      next: {
        ...base,
        state: 'WAITING',
        okStreak: 0,
        plate: input.first?.plate_no ?? null,
        remaining: input.first?.remaining_stops ?? null,
      },
      events,
    };
  }

  const f = input.first;
  let state: BusWatchState = w.state ?? 'WAITING';
  let plate = w.plate;
  let remaining = w.remaining;
  const announced = [...w.announced];

  const passed =
    (state === 'APPROACHING' || state === 'ARRIVING_NOW') &&
    f !== null &&
    ((plate !== null && f.plate_no !== plate) ||
      (remaining !== null && f.remaining_stops !== null && f.remaining_stops > remaining));
  if (passed) {
    events.push({ type: 'EVT-BUS-PASSED' });
    return {
      next: {
        ...base,
        state: 'WAITING',
        plate: f.plate_no,
        remaining: f.remaining_stops,
        announced,
      },
      events,
    };
  }

  if (f) {
    plate = f.plate_no;
    remaining = f.remaining_stops;
    if (f.stable) {
      const r = f.remaining_stops;
      const p = f.predict_min;
      const now1 = (r !== null && r <= 1) || (p !== null && p <= 2);
      const near2 = (r !== null && r <= 2) || (p !== null && p <= 4);
      if (now1 && (state === 'WAITING' || state === 'APPROACHING')) {
        state = 'ARRIVING_NOW';
        const key = f.plate_no ?? '';
        if (!announced.includes(key)) {
          announced.push(key);
          events.push({ type: 'EVT-BUS-APPROACH', plate: f.plate_no, low_floor: f.low_floor });
        }
      } else if (near2 && state === 'WAITING') {
        state = 'APPROACHING';
      }
    }
  }
  return { next: { ...base, state, plate, remaining, announced, okStreak: 0 }, events };
}

export function busWatchTimeout(
  w: BusWatch,
  at: number,
  pollAfterS: number,
): { next: BusWatch; events: BusWatchEvent[] } {
  if (done(w.state) || (w.lastInputAt !== null && at - w.lastInputAt <= 2 * pollAfterS * 1000)) {
    return { next: w, events: [] };
  }
  return stepBusWatch(w, { at, status: 'STALE', first: null });
}

export const boardBus = (w: BusWatch): BusWatch => (done(w.state) ? w : { ...w, state: 'BOARDED' });
export const endBusWatch = (w: BusWatch): BusWatch => ({ ...w, state: 'ENDED' });

import type { ArrivalStatus } from '@modu/contracts';

export const STABLE_WINDOW = 3;
export const STALE_AFTER_S = 60;
export const FROZEN_SOURCE_S = 60;
export const FROZEN_SAME_VALUE_S = 180;
export const SOURCE_ERROR_AFTER_FAILS = 3;

export interface ArrivalObs {
  order: number;
  plate_no: string | null;
  predict_min: number | null;
  remaining_stops: number | null;
  low_floor: boolean | null;
}

export interface PlateHistory {
  plate: string;
  values: { p: number | null; r: number | null }[];
  same_since: string;
}

export type FailKind = 'http' | 'timeout' | 'parse' | 'key' | 'quota';

export function updateHistory(
  prev: PlateHistory[],
  arrivals: ArrivalObs[],
  now: Date,
): PlateHistory[] {
  const out: PlateHistory[] = [];
  for (const a of arrivals) {
    if (!a.plate_no) continue;
    const v = { p: a.predict_min, r: a.remaining_stops };
    const old = prev.find((h) => h.plate === a.plate_no);
    if (!old) {
      out.push({ plate: a.plate_no, values: [v], same_since: now.toISOString() });
      continue;
    }
    const last = old.values.at(-1);
    const same = last !== undefined && last.p === v.p && last.r === v.r;
    out.push({
      plate: a.plate_no,
      values: [...old.values, v].slice(-STABLE_WINDOW),
      same_since: same ? old.same_since : now.toISOString(),
    });
  }
  return out;
}

export function isStable(h: PlateHistory | undefined): boolean {
  if (!h || h.values.length < STABLE_WINDOW) return false;
  const vs = h.values.slice(-STABLE_WINDOW);
  for (const v of vs) if (v.p === null || v.r === null) return false;
  for (let i = 1; i < vs.length; i++) {
    if (vs[i]!.p! > vs[i - 1]!.p! || vs[i]!.r! > vs[i - 1]!.r!) return false;
  }
  return true;
}

export function isFrozen(
  arrivals: ArrivalObs[],
  history: PlateHistory[],
  sourceTime: Date | null,
  now: Date,
): boolean {
  if (sourceTime) return (now.getTime() - sourceTime.getTime()) / 1000 > FROZEN_SOURCE_S;
  return arrivals.some((a) => {
    if (!a.plate_no || a.predict_min === null || a.predict_min <= 1) return false;
    const h = history.find((x) => x.plate === a.plate_no);
    if (!h) return false;
    return (now.getTime() - Date.parse(h.same_since)) / 1000 >= FROZEN_SAME_VALUE_S;
  });
}

export interface StatusInput {
  now: Date;
  lastSuccessAt: Date | null;
  failCount: number;
  lastFail: FailKind | null;
  noService: boolean;
  frozen: boolean;
}

export function decideStatus(s: StatusInput): ArrivalStatus {
  if (s.failCount > 0 && (s.lastFail === 'key' || s.lastFail === 'quota')) return 'SOURCE_ERROR';
  if (s.failCount >= SOURCE_ERROR_AFTER_FAILS) return 'SOURCE_ERROR';
  if (!s.lastSuccessAt) return 'SOURCE_ERROR';
  if ((s.now.getTime() - s.lastSuccessAt.getTime()) / 1000 > STALE_AFTER_S) return 'STALE';
  if (s.noService) return 'NO_SERVICE';
  if (s.frozen) return 'STALE';
  return 'OK';
}

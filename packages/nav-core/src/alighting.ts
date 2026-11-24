import {
  dist,
  localFrame,
  projectOnSegment,
  type LatLng,
  type LocalFrame,
  type XY,
} from './geo.ts';

export const ALIGHT = {
  pauseAccuracyM: 50,
  nowAccuracyM: 25,
  nowRadiusM: 60,
  rearmRadiusM: 80,
  nextRadiusM: 300,
  snapM: 60,
  passedStopM: 10,
  overshootM: 150,
  reverseM: 100,
  reverseStreak: 2,
  leftRouteM: 100,
  locatingMs: 30_000,
  lostMs: 60_000,
  endAfterNowMs: 10 * 60_000,
  windowBackM: 150,
  windowAheadM: 2_000,
  sliceMarginM: 500,
  alignSnapM: 60,
} as const;

export interface RideStopInput {
  seq: number;
  station_id: string;
  name: string;
  lat: number;
  lng: number;
}

export interface RideInput {
  stops: readonly RideStopInput[];
  shape?: readonly (readonly [number, number])[] | null;
  board_seq: number;
  alight_seq: number;
}

export interface RideStop {
  seq: number;
  stationId: string;
  name: string;
  xy: XY;
  along: number;
}

export interface RideGeometry {
  frame: LocalFrame;
  points: XY[];
  cum: number[];
  stops: RideStop[];
  board: RideStop;
  alight: RideStop;
  beforeAlight: RideStop;
  shapeSource: 'GBIS' | 'STOPS';
}

function polyline(points: XY[]): number[] {
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1]! + dist(points[i - 1]!, points[i]!));
  return cum;
}

interface Proj {
  along: number;
  offset: number;
}

function projectWindow(points: XY[], cum: number[], p: XY, from: number, to: number): Proj {
  let best: Proj = { along: 0, offset: Number.POSITIVE_INFINITY };
  for (let i = 0; i < points.length - 1; i++) {
    if (cum[i + 1]! < from || cum[i]! > to) continue;
    const { t, d } = projectOnSegment(p, points[i]!, points[i + 1]!);
    if (d < best.offset) best = { along: cum[i]! + t * (cum[i + 1]! - cum[i]!), offset: d };
  }
  return best;
}

function alignStops(points: XY[], cum: number[], stops: XY[]): number[] {
  const out: number[] = [];
  let floor = 0;
  for (const s of stops) {
    let run: Proj | null = null;
    let fallback: Proj = { along: floor, offset: Number.POSITIVE_INFINITY };
    for (let i = 0; i < points.length - 1; i++) {
      if (cum[i + 1]! < floor) continue;
      const { t, d } = projectOnSegment(s, points[i]!, points[i + 1]!);
      const along = Math.max(floor, cum[i]! + t * (cum[i + 1]! - cum[i]!));
      if (d < fallback.offset) fallback = { along, offset: d };
      if (d <= ALIGHT.alignSnapM) {
        if (!run || d < run.offset) run = { along, offset: d };
      } else if (run) break;
    }
    const at = (run ?? fallback).along;
    out.push(at);
    floor = at;
  }
  return out;
}

export function buildRide(input: RideInput): RideGeometry {
  const sorted = [...input.stops].sort((a, b) => a.seq - b.seq);
  const boardIdx = sorted.findIndex((s) => s.seq === input.board_seq);
  const alightIdx = sorted.findIndex((s) => s.seq === input.alight_seq);
  if (boardIdx < 0 || alightIdx < 0) throw new Error('board/alight stop not in route');
  if (alightIdx <= boardIdx) throw new Error('alight stop must come after board stop');
  const b = sorted[boardIdx]!;
  const frame = localFrame({ lat: b.lat, lng: b.lng });
  const stopXY = sorted.map((s) => frame.toXY({ lat: s.lat, lng: s.lng }));

  const shape = input.shape && input.shape.length >= 2 ? input.shape : null;
  let points = shape ? shape.map(([lng, lat]) => frame.toXY({ lat, lng })) : stopXY;
  let cum = polyline(points);
  const alongs = shape ? alignStops(points, cum, stopXY) : cum.slice();

  const from = Math.max(0, boardIdx - 1);
  const to = Math.min(sorted.length - 1, alightIdx + 1);
  if (shape) {
    const lo = Math.min(alongs[from]!, alongs[boardIdx]! - ALIGHT.sliceMarginM);
    const hi = Math.max(alongs[to]!, alongs[alightIdx]! + ALIGHT.sliceMarginM);
    const keep: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const segIn = (cum[i + 1] ?? cum[i]!) >= lo && (cum[i - 1] ?? cum[i]!) <= hi;
      if (segIn) keep.push(i);
    }
    if (keep.length >= 2) {
      const off = cum[keep[0]!]!;
      points = keep.map((i) => points[i]!);
      cum = keep.map((i) => cum[i]! - off);
      for (let i = 0; i < alongs.length; i++) alongs[i] = alongs[i]! - off;
    }
  }

  const stops: RideStop[] = [];
  for (let i = from; i <= to; i++) {
    const s = sorted[i]!;
    stops.push({
      seq: s.seq,
      stationId: s.station_id,
      name: s.name,
      xy: stopXY[i]!,
      along: alongs[i]!,
    });
  }
  const find = (seq: number) => stops.find((s) => s.seq === seq)!;
  return {
    frame,
    points,
    cum,
    stops,
    board: find(input.board_seq),
    alight: find(input.alight_seq),
    beforeAlight: find(sorted[alightIdx - 1]!.seq),
    shapeSource: shape ? 'GBIS' : 'STOPS',
  };
}

export type RideState = 'BOARDED' | 'NEXT_IS_ALIGHT' | 'ALIGHT_NOW' | 'ENDED';

export interface Ride {
  state: RideState;
  startedAt: number;
  lastFixAt: number;
  along: number | null;
  seqNow: number;
  locating: boolean;
  lost: boolean;
  passed: boolean;
  wrongWay: boolean;
  nowAt: number | null;
  nowArmed: boolean;
  reverseCount: number;
  told: { next: boolean; passed: boolean; lost: boolean; wrongWay: boolean };
  endReason: 'USER' | 'LEFT' | 'TIMEOUT' | null;
}

export type RideEvent =
  | { type: 'EVT-ALIGHT-NEXT'; stop: string }
  | { type: 'EVT-ALIGHT-NOW'; stop: string }
  | { type: 'EVT-ALIGHT-PASSED'; stop: string }
  | { type: 'EVT-ALIGHT-LOST' }
  | { type: 'EVT-ALIGHT-WRONG-WAY' }
  | { type: 'EVT-ALIGHT-ENDED'; reason: 'LEFT' | 'TIMEOUT' };

export interface RideFix {
  lat: number;
  lng: number;
  accuracy_m: number;
  at: number;
}

export function startRide(g: RideGeometry, at: number): Ride {
  return {
    state: 'BOARDED',
    startedAt: at,
    lastFixAt: at,
    along: null,
    seqNow: g.board.seq,
    locating: false,
    lost: false,
    passed: false,
    wrongWay: false,
    nowAt: null,
    nowArmed: true,
    reverseCount: 0,
    told: { next: false, passed: false, lost: false, wrongWay: false },
    endReason: null,
  };
}

export interface RideStep {
  ride: Ride;
  events: RideEvent[];
}

export const stopsLeft = (g: RideGeometry, r: Ride): number =>
  Math.max(0, g.alight.seq - Math.max(r.seqNow, g.board.seq));

export function rideFix(g: RideGeometry, prev: Ride, fix: RideFix): RideStep {
  if (prev.state === 'ENDED') return { ride: prev, events: [] };
  const r: Ride = { ...prev, told: { ...prev.told }, lastFixAt: fix.at, lost: false };
  const events: RideEvent[] = [];
  if (prev.lost) r.told.lost = false;

  if (fix.accuracy_m > ALIGHT.pauseAccuracyM) {
    r.locating = true;
    return { ride: r, events };
  }
  r.locating = false;

  const p = g.frame.toXY({ lat: fix.lat, lng: fix.lng });
  const last = g.cum[g.cum.length - 1]!;
  const proj =
    prev.along === null
      ? projectWindow(g.points, g.cum, p, 0, last)
      : projectWindow(
          g.points,
          g.cum,
          p,
          prev.along - ALIGHT.windowBackM,
          prev.along + ALIGHT.windowAheadM,
        );
  const onRoute = proj.offset <= ALIGHT.snapM;
  const alightApproach = Math.min(g.beforeAlight.along + ALIGHT.passedStopM, g.alight.along);
  // Until the preceding stop is reached, a fix near the boarding stop may match either leg.
  if (
    onRoute &&
    (prev.along === null || prev.along < g.beforeAlight.along) &&
    proj.along >= alightApproach &&
    dist(p, g.board.xy) <= fix.accuracy_m
  ) {
    return { ride: r, events };
  }
  if (onRoute) r.along = proj.along;
  const dAlight = dist(p, g.alight.xy);
  const good = fix.accuracy_m <= ALIGHT.nowAccuracyM;

  if (r.along !== null) {
    for (const s of g.stops)
      if (s.along + ALIGHT.passedStopM <= r.along) r.seqNow = Math.max(r.seqNow, s.seq);
  }

  if (onRoute && good && r.along !== null && r.along < g.board.along - ALIGHT.reverseM) {
    r.reverseCount = prev.reverseCount + 1;
    if (r.reverseCount >= ALIGHT.reverseStreak) {
      r.wrongWay = true;
      if (!r.told.wrongWay) {
        r.told.wrongWay = true;
        events.push({ type: 'EVT-ALIGHT-WRONG-WAY' });
      }
    }
  } else if (onRoute && r.along !== null && r.along >= g.board.along) {
    r.reverseCount = 0;
    r.wrongWay = false;
  }

  if (
    prev.state === 'ALIGHT_NOW' &&
    good &&
    proj.offset > ALIGHT.leftRouteM &&
    dAlight > ALIGHT.leftRouteM
  ) {
    r.state = 'ENDED';
    r.endReason = 'LEFT';
    events.push({ type: 'EVT-ALIGHT-ENDED', reason: 'LEFT' });
    return { ride: r, events };
  }

  if (!r.nowArmed && dAlight > ALIGHT.rearmRadiusM) r.nowArmed = true;

  const alongToAlight = g.alight.along - proj.along;
  const onAlightLeg =
    onRoute && proj.along >= g.beforeAlight.along && alongToAlight >= -ALIGHT.nowRadiusM;
  const passedPrev = onAlightLeg && proj.along >= g.beforeAlight.along + ALIGHT.passedStopM;
  if (r.state === 'BOARDED' && (passedPrev || (onAlightLeg && dAlight <= ALIGHT.nextRadiusM))) {
    r.state = 'NEXT_IS_ALIGHT';
  }

  // On a loop, a rider can be close to the alighting stop long before reaching its route leg.
  if (
    (r.state === 'NEXT_IS_ALIGHT' || r.state === 'BOARDED') &&
    onAlightLeg &&
    proj.along >= alightApproach &&
    alongToAlight <= ALIGHT.nowRadiusM &&
    dAlight <= ALIGHT.nowRadiusM &&
    good &&
    r.nowArmed
  ) {
    r.state = 'ALIGHT_NOW';
    r.nowAt = fix.at;
    r.nowArmed = false;
    r.told.next = true;
    events.push({ type: 'EVT-ALIGHT-NOW', stop: g.alight.name });
  } else if (r.state === 'NEXT_IS_ALIGHT' && !r.told.next) {
    r.told.next = true;
    events.push({ type: 'EVT-ALIGHT-NEXT', stop: g.alight.name });
  }

  const overshoot =
    r.seqNow > g.alight.seq || (r.along !== null && r.along > g.alight.along + ALIGHT.overshootM);
  if (overshoot && onRoute && dAlight > ALIGHT.nowRadiusM) {
    r.passed = true;
    if (!r.told.passed) {
      r.told.passed = true;
      events.push({ type: 'EVT-ALIGHT-PASSED', stop: g.alight.name });
    }
  }
  return { ride: r, events };
}

export function rideTick(prev: Ride, at: number): RideStep {
  if (prev.state === 'ENDED') return { ride: prev, events: [] };
  const r: Ride = { ...prev, told: { ...prev.told } };
  const events: RideEvent[] = [];
  if (
    prev.state === 'ALIGHT_NOW' &&
    prev.nowAt !== null &&
    at - prev.nowAt >= ALIGHT.endAfterNowMs
  ) {
    r.state = 'ENDED';
    r.endReason = 'TIMEOUT';
    return { ride: r, events: [{ type: 'EVT-ALIGHT-ENDED', reason: 'TIMEOUT' }] };
  }
  const quiet = at - prev.lastFixAt;
  if (quiet >= ALIGHT.locatingMs) r.locating = true;
  if (quiet >= ALIGHT.lostMs) {
    r.lost = true;
    if (!r.told.lost) {
      r.told.lost = true;
      events.push({ type: 'EVT-ALIGHT-LOST' });
    }
  }
  return { ride: r, events };
}

export function rideNotYet(prev: Ride): Ride {
  if (prev.state !== 'ALIGHT_NOW') return prev;
  return { ...prev, state: 'NEXT_IS_ALIGHT', nowArmed: false, nowAt: null };
}

export const rideEnd = (prev: Ride): Ride =>
  prev.state === 'ENDED' ? prev : { ...prev, state: 'ENDED', endReason: 'USER' };

export const metersToAlight = (g: RideGeometry, r: Ride): number | null =>
  r.along === null ? null : Math.max(0, g.alight.along - r.along);

export type { LatLng };

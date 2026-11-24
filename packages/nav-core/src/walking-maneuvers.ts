import {
  MANEUVER_INSTRUCTION_KEYS,
  type ManeuverType,
  type PolicyValues,
  type WalkRoute,
} from '@modu/contracts';

export type Maneuver = WalkRoute['maneuvers'][number];
type LngLat = [number, number];

export interface ManeuverSegment {
  coords: LngLat[];
  lengthM: number;
  isCrossing: boolean;
  isElevator: boolean;
}

const RAD = Math.PI / 180;

export function bearingDeg(a: LngLat, b: LngLat): number {
  const [l1, p1] = [a[0] * RAD, a[1] * RAD];
  const [l2, p2] = [b[0] * RAD, b[1] * RAD];
  const y = Math.sin(l2 - l1) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(l2 - l1);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

const same = (a: LngLat, b: LngLat) => a[0] === b[0] && a[1] === b[1];

function headingIn(coords: readonly LngLat[]): number | null {
  const a = coords[0]!;
  const b = coords.find((c) => !same(c, a));
  return b ? bearingDeg(a, b) : null;
}

function headingOut(coords: readonly LngLat[]): number | null {
  const b = coords.at(-1)!;
  const a = [...coords].reverse().find((c) => !same(c, b));
  return a ? bearingDeg(a, b) : null;
}

export function turnDelta(fromDeg: number, toDeg: number): number {
  return ((((toDeg - fromDeg + 540) % 360) + 360) % 360) - 180;
}

export function classifyTurn(delta: number): ManeuverType | null {
  const a = Math.abs(delta);
  if (a < 30) return null;
  const right = delta > 0;
  if (a < 60) return right ? 'SLIGHT_RIGHT' : 'SLIGHT_LEFT';
  if (a <= 135) return right ? 'RIGHT' : 'LEFT';
  return right ? 'SHARP_RIGHT' : 'SHARP_LEFT';
}

type LeadTable = PolicyValues['lead_distances']['voice'];

function leadFor(type: ManeuverType, table: LeadTable): number[] {
  switch (type) {
    case 'LEFT':
    case 'RIGHT':
    case 'SHARP_LEFT':
    case 'SHARP_RIGHT':
      return [...table.TURN];
    case 'SLIGHT_LEFT':
    case 'SLIGHT_RIGHT':
      return [...table.SLIGHT];
    case 'CROSSING':
      return [...table.CROSSING];
    case 'ELEVATOR':
      return [...table.ELEVATOR];
    case 'ARRIVE':
      return [...table.ARRIVE];
    default:
      return [];
  }
}

export function buildManeuvers(segments: readonly ManeuverSegment[], lead: LeadTable): Maneuver[] {
  if (segments.length === 0) return [];
  const out: Maneuver[] = [];
  let sinceLast = 0;
  const push = (type: ManeuverType, at: LngLat, bearing: number | null) => {
    const d = Math.round(sinceLast);
    out.push({
      seq: out.length + 1,
      type,
      at: { lat: at[1], lng: at[0] },
      distance_from_prev_m: d,
      bearing_deg: Math.round(bearing ?? 0) % 360,
      instruction_key: MANEUVER_INSTRUCTION_KEYS[type],
      params: { distance_m: d, lead_m: leadFor(type, lead) },
    });
    sinceLast = 0;
  };

  const first = segments[0]!;
  const origin = first.coords[0]!;
  const initialHeading = headingIn(first.coords);
  push('DEPART', origin, initialHeading);
  if (first.isCrossing) push('CROSSING', origin, initialHeading);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (i > 0) {
      const prev = segments[i - 1]!;
      const at = seg.coords[0]!;
      const inDeg = headingIn(seg.coords);
      let type: ManeuverType | null = null;
      if (seg.isCrossing && !prev.isCrossing) type = 'CROSSING';
      else if (seg.isElevator && !prev.isElevator) type = 'ELEVATOR';
      else {
        const outDeg = headingOut(prev.coords);
        if (inDeg !== null && outDeg !== null) type = classifyTurn(turnDelta(outDeg, inDeg));
      }
      if (type) push(type, at, inDeg);
    }
    sinceLast += seg.lengthM;
  }
  const last = segments.at(-1)!;
  push('ARRIVE', last.coords.at(-1)!, headingOut(last.coords));
  return out;
}

import type { ManeuverType, WalkRoute } from '@modu/contracts';
import {
  dist,
  localFrame,
  projectOnSegment,
  type LatLng,
  type LocalFrame,
  type XY,
} from './geo.ts';

export type RouteManeuverInput = WalkRoute['maneuvers'][number];

export interface NavRouteInput {
  geometry: { coordinates: [number, number][] };
  maneuvers: RouteManeuverInput[];
}

export interface RouteManeuver {
  seq: number;
  type: ManeuverType;
  instructionKey: string;
  along: number;
  leadM: number[];
}

export interface NavRoute {
  frame: LocalFrame;
  points: XY[];
  cum: number[];
  length: number;
  destination: XY;
  maneuvers: RouteManeuver[];
}

export interface Projection {
  along: number;
  offset: number;
}

export function project(route: NavRoute, p: XY, hintAlong?: number): Projection {
  let best: Projection | null = null;
  for (let i = 0; i < route.points.length - 1; i++) {
    const a = route.points[i]!;
    const b = route.points[i + 1]!;
    const { t, d } = projectOnSegment(p, a, b);
    const along = route.cum[i]! + t * (route.cum[i + 1]! - route.cum[i]!);
    if (
      !best ||
      d < best.offset - 1 ||
      (d <= best.offset + 1 &&
        hintAlong !== undefined &&
        Math.abs(along - hintAlong) < Math.abs(best.along - hintAlong))
    ) {
      best = { along, offset: d };
    }
  }
  return best ?? { along: 0, offset: Number.POSITIVE_INFINITY };
}

export function buildNavRoute(input: NavRouteInput): NavRoute {
  const coords = input.geometry.coordinates;
  if (coords.length < 2) throw new Error('route geometry needs at least 2 points');
  const origin: LatLng = { lat: coords[0]![1], lng: coords[0]![0] };
  const frame = localFrame(origin);
  const points = coords.map(([lng, lat]) => frame.toXY({ lat, lng }));
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1]! + dist(points[i - 1]!, points[i]!));
  const length = cum[cum.length - 1]!;
  const base: NavRoute = {
    frame,
    points,
    cum,
    length,
    destination: points[points.length - 1]!,
    maneuvers: [],
  };
  let floor = 0;
  const maneuvers = [...input.maneuvers]
    .sort((a, b) => a.seq - b.seq)
    .map((m): RouteManeuver => {
      let along: number;
      if (m.type === 'DEPART') along = 0;
      else if (m.type === 'ARRIVE') along = length;
      else along = Math.max(floor, project(base, frame.toXY(m.at), floor).along);
      floor = along;
      return {
        seq: m.seq,
        type: m.type,
        instructionKey: m.instruction_key,
        along,
        leadM: [...m.params.lead_m],
      };
    });
  return { ...base, maneuvers };
}

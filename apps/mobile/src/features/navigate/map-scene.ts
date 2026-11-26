import type { WalkRoute, WalkRouteProfile } from '@modu/contracts';
import { t } from '@modu/copy';
import type { LatLng, MapMarker, MapRouteLine, MapScene, MapUnverifiedLine } from '@modu/ui/map';
import { routeCautionLines, routeConditionSpans, routeFeatureMarkers } from '../routes/present.ts';

const R = 6_371_000;

function meters(a: LatLng, b: LatLng): number {
  const k = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  const dx = ((b.lng - a.lng) * Math.PI * R * k) / 180;
  const dy = ((b.lat - a.lat) * Math.PI * R) / 180;
  return Math.hypot(dx, dy);
}

export function splitPath(
  path: LatLng[],
  alongM: number,
): { passed: LatLng[]; remaining: LatLng[] } {
  if (path.length < 2 || alongM <= 0) return { passed: [], remaining: path };
  let acc = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const seg = meters(a, b);
    if (acc + seg >= alongM) {
      const f = seg === 0 ? 0 : (alongM - acc) / seg;
      const cut = { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f };
      return { passed: [...path.slice(0, i), cut], remaining: [cut, ...path.slice(i)] };
    }
    acc += seg;
  }
  return { passed: path, remaining: [path.at(-1)!] };
}

export function remainingSpans(
  spans: WalkRoute['unverified_spans'],
  alongM: number,
  profile?: WalkRouteProfile,
): MapUnverifiedLine[] {
  const out: MapUnverifiedLine[] = [];
  spans.forEach((s, i) => {
    const rest = remainingSpanPath(s, alongM);
    if (rest.length > 1)
      out.push({ id: `unverified-${i}`, path: rest, ...(profile ? { profile } : null) });
  });
  return out;
}

function remainingSpanPath(span: WalkRoute['unverified_spans'][number], alongM: number): LatLng[] {
  if (span.end_m <= alongM) return [];
  const path = span.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
  return splitPath(path, alongM - span.start_m).remaining;
}

export function navScene(q: {
  route: WalkRoute;
  alongM: number;
  nextSeq: number | null;
  showStart: boolean;
}): MapScene {
  const path = q.route.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
  const { passed, remaining } = splitPath(path, q.alongM);
  const routes: MapRouteLine[] = [];
  const profile = q.route.profiles?.[0];
  if (passed.length > 1) routes.push({ id: 'passed', path: passed, selected: false });
  if (remaining.length > 1)
    routes.push({
      id: 'remaining',
      path: remaining,
      selected: true,
      ...(profile ? { profile } : null),
    });
  const markers: MapMarker[] = [];
  const start = path[0];
  if (start && q.showStart)
    markers.push({ id: 'start', kind: 'START', position: start, label: t('trip.origin') });
  const next = q.nextSeq !== null ? q.route.maneuvers.find((m) => m.seq === q.nextSeq) : undefined;
  if (next && next.type !== 'ARRIVE')
    markers.push({ id: 'next', kind: 'POINT', position: next.at, label: t('nav.map.next_point') });
  const end = path.at(-1);
  if (end)
    markers.push({ id: 'dest', kind: 'END', position: end, label: t('nav.map.destination') });
  markers.push(
    ...routeFeatureMarkers(
      q.route,
      q.alongM,
      markers.map(({ position }) => position),
    ),
  );
  const unverified = remainingSpans(q.route.unverified_spans, q.alongM, profile);
  const routeConditions = routeConditionSpans(q.route).flatMap((span, index) => {
    const path = remainingSpanPath(span, q.alongM);
    return path.length > 1 ? [{ id: `route-condition-${index}`, kind: span.kind, path }] : [];
  });
  return {
    routes,
    blocked: routeCautionLines(q.route, q.alongM),
    markers,
    ...(unverified.length ? { unverified } : {}),
    ...(routeConditions.length ? { routeConditions } : {}),
  };
}

import type { RouteStopsResponse, TransitArrivalsResponse, TransitPlan } from '@modu/contracts';
import { t } from '@modu/copy';
import { isTagoRouteId } from '@modu/nav-core/transit';
import type { LatLng, MapMarker, MapRouteLine, MapScene } from '@modu/ui/map';

type Stop = RouteStopsResponse['stops'][number];
type Arrival = TransitArrivalsResponse['arrivals'][number];

const pt = (s: Stop): LatLng => ({ lat: s.lat, lng: s.lng });

function d2(a: LatLng, b: LatLng): number {
  const k = Math.cos((a.lat * Math.PI) / 180);
  const dx = (a.lng - b.lng) * k;
  const dy = a.lat - b.lat;
  return dx * dx + dy * dy;
}

function nearest(path: LatLng[], p: LatLng, from: number): number {
  let best = from;
  let bestD = Infinity;
  for (let i = from; i < path.length; i++) {
    const d = d2(path[i]!, p);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export function stopAt(stops: RouteStopsResponse, seq: number): Stop | undefined {
  return stops.stops.find((s) => s.seq === seq);
}

export function routePath(stops: RouteStopsResponse, fromSeq: number, toSeq: number): LatLng[] {
  const a = stopAt(stops, fromSeq);
  const b = stopAt(stops, toSeq);
  if (!a || !b || toSeq <= fromSeq) return a ? [pt(a)] : [];
  const shape = stops.shape?.coordinates.map(([lng, lat]) => ({ lat, lng })) ?? null;
  if (shape && shape.length >= 2) {
    const i0 = nearest(shape, pt(a), 0);
    const i1 = nearest(shape, pt(b), i0);
    if (i1 > i0) return [pt(a), ...shape.slice(i0, i1 + 1), pt(b)];
  }
  return stops.stops.filter((s) => s.seq >= fromSeq && s.seq <= toSeq).map(pt);
}

export interface BusOnMap {
  order: number;
  seq: number;
  position: LatLng;
  remaining: number;
}

export function busesOnMap(
  stops: RouteStopsResponse,
  boardSeq: number,
  arrivals: readonly Arrival[],
): BusOnMap[] {
  const out: BusOnMap[] = [];
  for (const a of arrivals) {
    if (a.remaining_stops === null) continue;
    const seq = boardSeq - a.remaining_stops;
    const s = stopAt(stops, seq);
    if (!s) continue;
    out.push({ order: a.order, seq, position: pt(s), remaining: a.remaining_stops });
  }
  return out;
}

export interface SceneWithFit {
  scene: MapScene;
  fit: LatLng[];
}

export function approachScene(q: {
  stops: RouteStopsResponse;
  boardSeq: number;
  alightSeq: number;
  routeNo: string;
  arrivals: readonly Arrival[];
  me: LatLng | null;
  walks?: { to: LatLng[] | null; from: LatLng[] | null; dashed?: LatLng[][] };
  dest?: LatLng | null;
}): SceneWithFit {
  const ride = routePath(q.stops, q.boardSeq, q.alightSeq);
  const buses = isTagoRouteId(q.stops.route_id) ? busesOnMap(q.stops, q.boardSeq, q.arrivals) : [];
  const first = buses.find((b) => b.order === Math.min(...buses.map((x) => x.order)));
  const routes: MapRouteLine[] = [];
  routes.push(...walkLines(q.walks));
  if (first && first.seq < q.boardSeq) {
    routes.push({
      id: 'coming',
      path: routePath(q.stops, first.seq, q.boardSeq),
      selected: false,
    });
  }
  routes.push({ id: 'ride', path: ride, selected: true });
  const board = stopAt(q.stops, q.boardSeq);
  const alight = stopAt(q.stops, q.alightSeq);
  const markers: MapMarker[] = [];
  if (board)
    markers.push({ id: 'board', kind: 'START', position: pt(board), label: t('bus.map.board') });
  if (alight)
    markers.push({ id: 'alight', kind: 'END', position: pt(alight), label: t('bus.map.alight') });
  if (q.dest) markers.push(destMarker(q.dest));
  for (const b of first ? [first] : []) {
    markers.push({
      id: `bus-${b.order}`,
      kind: 'BUS',
      position: b.position,
      label:
        b.remaining === 0
          ? t('bus.map.bus_here', { route: q.routeNo })
          : t('bus.map.bus_stops', { route: q.routeNo, n: b.remaining }),
    });
  }
  if (q.me) markers.push({ id: 'me', kind: 'ME', position: q.me, label: t('map.me') });
  const fit = [
    ...ride,
    ...(q.walks?.to ?? []),
    ...(q.walks?.from ?? []),
    ...(q.dest ? [q.dest] : []),
    ...(first ? [first.position] : []),
    ...(q.me ? [q.me] : []),
  ];
  return { scene: { routes, blocked: [], markers }, fit };
}

export function walkLeg(
  w: {
    geometry: { coordinates: number[][] };
    unverified_spans: { geometry: { coordinates: number[][] } }[];
  } | null,
  _from: LatLng | null,
  _to: LatLng | null,
): { path: LatLng[] | null; dashed: LatLng[][] } {
  const pts = (c: number[][]) => c.map(([lng, lat]) => ({ lat: lat!, lng: lng! }));
  if (w)
    return {
      path: pts(w.geometry.coordinates),
      dashed: w.unverified_spans.map((s) => pts(s.geometry.coordinates)),
    };
  return { path: null, dashed: [] };
}

export const walkPath = (w: { geometry: { coordinates: number[][] } } | null): LatLng[] | null =>
  w ? w.geometry.coordinates.map(([lng, lat]) => ({ lat: lat!, lng: lng! })) : null;

const station = (x: { lat: number; lng: number }): LatLng => ({ lat: x.lat, lng: x.lng });

export function busWalks(
  plan: TransitPlan,
  start: LatLng | null,
  dest: LatLng | null,
): { to: LatLng[] | null; from: LatLng[] | null } {
  const end = plan.transfer
    ? plan.transfer.walk_m > 0
      ? station(plan.transfer.board_station)
      : null
    : dest;
  const after = plan.transfer ? plan.transfer.walk : plan.egress_walk;
  return {
    to: walkLeg(plan.access_walk, start, station(plan.board_station)).path,
    from: walkLeg(after, station(plan.alight_station), end).path,
  };
}

const destMarker = (p: LatLng): MapMarker => ({
  id: 'dest',
  kind: 'POINT',
  position: p,
  label: t('bus.map.dest'),
});

function walkLines(walks: { to?: LatLng[] | null; from?: LatLng[] | null } | undefined) {
  const out: MapRouteLine[] = [];
  if (walks?.to && walks.to.length > 1)
    out.push({ id: 'walk-to', path: walks.to, selected: false });
  if (walks?.from && walks.from.length > 1)
    out.push({ id: 'walk-from', path: walks.from, selected: false });
  return out;
}

export function planScene(q: {
  plan: TransitPlan;
  stops: RouteStopsResponse | null;
  transferStops: RouteStopsResponse | null;
  start: LatLng | null;
  dest: LatLng | null;
}): SceneWithFit {
  const p = q.plan;
  const tr = p.transfer;
  const lastAlight = station(tr ? tr.alight_station : p.alight_station);
  const toWalk = walkLeg(p.access_walk, q.start, station(p.board_station)).path;
  const lastWalk = walkLeg(p.egress_walk, lastAlight, q.dest).path;
  const midWalk = tr ? walkPath(tr.walk) : null;
  const routes: MapRouteLine[] = walkLines({ to: toWalk, from: lastWalk });
  if (midWalk && midWalk.length > 1)
    routes.push({ id: 'walk-transfer', path: midWalk, selected: false });
  const ride1 = q.stops ? routePath(q.stops, p.board_station.seq, p.alight_station.seq) : [];
  if (ride1.length > 1)
    routes.push({
      id: 'ride',
      path: ride1,
      selected: true,
      label: t('itin.route', { route: p.route_no }),
    });
  const ride2 =
    tr && q.transferStops
      ? routePath(q.transferStops, tr.board_station.seq, tr.alight_station.seq)
      : [];
  if (tr && ride2.length > 1)
    routes.push({
      id: 'ride-transfer',
      path: ride2,
      selected: true,
      label: t('itin.route', { route: tr.route_no }),
    });
  const markers: MapMarker[] = [
    { id: 'board', kind: 'START', position: station(p.board_station), label: t('bus.map.board') },
  ];
  if (tr?.walk) {
    markers.push({
      id: 'transfer-alight',
      kind: 'END',
      position: station(p.alight_station),
      label: t('bus.map.alight'),
    });
  }
  if (tr)
    markers.push({
      id: 'transfer',
      kind: 'POINT',
      position: station(tr.board_station),
      label: t('bus.map.transfer'),
    });
  markers.push({ id: 'alight', kind: 'END', position: lastAlight, label: t('bus.map.alight') });
  if (q.dest) markers.push(destMarker(q.dest));
  const fit = [
    ...(toWalk ?? (q.start ? [q.start] : [])),
    ...ride1,
    ...(midWalk ?? []),
    ...ride2,
    ...(lastWalk ?? []),
    ...markers.map((m) => m.position),
  ];
  return { scene: { routes, blocked: [], markers }, fit };
}

export function rideScene(q: {
  stops: RouteStopsResponse;
  boardSeq: number;
  alightSeq: number;
  seqNow: number | null;
  me: LatLng | null;
  walks?: { to: LatLng[] | null; from: LatLng[] | null };
  dest?: LatLng | null;
}): SceneWithFit {
  const at = Math.min(Math.max(q.seqNow ?? q.boardSeq, q.boardSeq), q.alightSeq);
  const routes: MapRouteLine[] = walkLines(q.walks);
  if (at > q.boardSeq)
    routes.push({ id: 'passed', path: routePath(q.stops, q.boardSeq, at), selected: false });
  const remaining = routePath(q.stops, at, q.alightSeq);
  if (remaining.length > 1) routes.push({ id: 'remaining', path: remaining, selected: true });
  const markers: MapMarker[] = [];
  const alight = stopAt(q.stops, q.alightSeq);
  const next = at + 1 < q.alightSeq ? stopAt(q.stops, at + 1) : undefined;
  if (next)
    markers.push({
      id: 'next',
      kind: 'POINT',
      position: pt(next),
      label: t('bus.map.next', { stop: next.name }),
    });
  if (alight)
    markers.push({ id: 'alight', kind: 'END', position: pt(alight), label: t('bus.map.alight') });
  if (q.dest) markers.push(destMarker(q.dest));
  if (q.me) markers.push({ id: 'me', kind: 'ME', position: q.me, label: t('map.me') });
  const fit = [
    ...remaining,
    ...(q.walks?.from ?? []),
    ...(q.dest ? [q.dest] : []),
    ...(q.me ? [q.me] : []),
  ];
  return { scene: { routes, blocked: [], markers }, fit };
}

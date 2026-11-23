import type { RoutingArea, SnapCandidate } from './area.sql.ts';
import { SNAP_RADIUS_M } from './area.sql.ts';
import type { Snap } from './candidates.sql.ts';

export interface SnapChoice {
  origin: Snap;
  destination: Snap;
  connect: { origin: boolean; destination: boolean };
  rawConnected: boolean;
}

export type SnapPick = { kind: 'OK'; choice: SnapChoice } | { kind: 'NO_END'; nearOnly: boolean };

export const CONNECT_SCORE_FACTOR = 2;

const score = (s: SnapCandidate) =>
  s.distanceM <= SNAP_RADIUS_M ? s.distanceM : s.distanceM * CONNECT_SCORE_FACTOR;

function components(area: RoutingArea, ok: (edgeId: number) => boolean): (node: number) => number {
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let r = x;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    let y = x;
    while (parent.has(y) && parent.get(y) !== r) {
      const next = parent.get(y)!;
      parent.set(y, r);
      y = next;
    }
    return r;
  };
  for (const e of area.edges.values()) {
    if (!ok(e.id)) continue;
    if (!parent.has(e.source)) parent.set(e.source, e.source);
    if (!parent.has(e.target)) parent.set(e.target, e.target);
    const a = find(e.source);
    const b = find(e.target);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  }
  return find;
}

export function chooseSnaps(
  area: RoutingArea,
  ok: (edgeId: number) => boolean,
  allowConnect: boolean,
): SnapPick {
  const usable = (list: readonly SnapCandidate[]) =>
    list.filter((c) => area.edges.has(c.edgeId) && ok(c.edgeId));
  const oNear = area.originNear ?? area.originSnaps;
  const dNear = area.destinationNear ?? area.destinationSnaps;
  let needO = false;
  let needD = false;
  const raw = components(area, () => true);
  if (allowConnect) {
    const compsOf = (list: readonly SnapCandidate[]) =>
      new Set(
        list
          .filter((c) => area.edges.has(c.edgeId))
          .map((c) => raw(area.edges.get(c.edgeId)!.source)),
      );
    const o50 = compsOf(area.originSnaps);
    const d50 = compsOf(area.destinationSnaps);
    const oAll = compsOf(oNear);
    const dAll = compsOf(dNear);
    needO = o50.size === 0 || ![...o50].some((k) => dAll.has(k));
    needD = d50.size === 0 || ![...d50].some((k) => oAll.has(k));
  }
  const o = usable(needO ? oNear : area.originSnaps);
  const d = usable(needD ? dNear : area.destinationSnaps);
  if (o.length === 0 || d.length === 0) {
    const nearOnly =
      (area.originSnaps.length === 0 && (area.originNear?.length ?? 0) > 0) ||
      (area.destinationSnaps.length === 0 && (area.destinationNear?.length ?? 0) > 0);
    return { kind: 'NO_END', nearOnly };
  }
  const comp = components(area, ok);
  const best = (list: SnapCandidate[]) => {
    const m = new Map<number, SnapCandidate>();
    for (const c of list) {
      const k = comp(area.edges.get(c.edgeId)!.source);
      const cur = m.get(k);
      if (!cur || score(c) < score(cur) || (score(c) === score(cur) && c.edgeId < cur.edgeId))
        m.set(k, c);
    }
    return m;
  };
  const bo = best(o);
  const bd = best(d);
  let pick: [SnapCandidate, SnapCandidate] | null = null;
  for (const [k, oc] of bo) {
    const dc = bd.get(k);
    if (!dc) continue;
    if (
      !pick ||
      score(oc) + score(dc) < score(pick[0]) + score(pick[1]) ||
      (score(oc) + score(dc) === score(pick[0]) + score(pick[1]) &&
        (oc.edgeId < pick[0].edgeId ||
          (oc.edgeId === pick[0].edgeId && dc.edgeId < pick[1].edgeId)))
    )
      pick = [oc, dc];
  }
  const [oc, dc] = pick ?? [o[0]!, d[0]!];
  return {
    kind: 'OK',
    choice: {
      origin: { ...oc, edge: area.edges.get(oc.edgeId)! },
      destination: { ...dc, edge: area.edges.get(dc.edgeId)! },
      connect: { origin: oc.distanceM > SNAP_RADIUS_M, destination: dc.distanceM > SNAP_RADIUS_M },
      rawConnected:
        raw(area.edges.get(oc.edgeId)!.source) === raw(area.edges.get(dc.edgeId)!.source),
    },
  };
}

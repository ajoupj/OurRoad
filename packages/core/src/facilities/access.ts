import type { AccessStatus } from '@modu/contracts';

export const ACCESS_ENTRY_RADIUS_M = 30;
export const ACCESS_LINK_MAX_M = 200;

export type EdgeClass = 'ALLOWED' | 'UNKNOWN' | 'VIOLATION';

export interface AccessEdge {
  id: number;
  source: number;
  target: number;
  lengthM: number;
  cls: EdgeClass;
}

export interface AccessQuery {
  entryEdges: { id: number; distanceM: number }[];
  routeNodes: Set<number>;
  limitM?: number;
}

export function linkDistance(
  edges: Map<number, AccessEdge>,
  q: AccessQuery,
  usable: (c: EdgeClass) => boolean,
  limitM = ACCESS_LINK_MAX_M,
): number | null {
  const adj = new Map<number, { to: number; w: number }[]>();
  for (const e of edges.values()) {
    if (!usable(e.cls)) continue;
    (adj.get(e.source) ?? adj.set(e.source, []).get(e.source)!).push({
      to: e.target,
      w: e.lengthM,
    });
    (adj.get(e.target) ?? adj.set(e.target, []).get(e.target)!).push({
      to: e.source,
      w: e.lengthM,
    });
  }
  const dist = new Map<number, number>();
  const push = (n: number, d: number) => {
    if (d <= limitM && d < (dist.get(n) ?? Infinity)) dist.set(n, d);
  };
  for (const s of q.entryEdges) {
    const e = edges.get(s.id);
    if (!e || !usable(e.cls)) continue;
    push(e.source, s.distanceM + e.lengthM / 2);
    push(e.target, s.distanceM + e.lengthM / 2);
  }
  const done = new Set<number>();
  for (;;) {
    let cur: number | null = null;
    let best = Infinity;
    for (const [n, d] of dist) if (!done.has(n) && d < best) [cur, best] = [n, d];
    if (cur === null) return null;
    if (q.routeNodes.has(cur)) return Math.round(best);
    done.add(cur);
    for (const { to, w } of adj.get(cur) ?? []) push(to, best + w);
  }
}

export function decideAccess(
  edges: Map<number, AccessEdge>,
  q: AccessQuery,
): { status: AccessStatus; walkM: number | null } {
  if (q.entryEdges.length === 0) return { status: 'UNVERIFIED', walkM: null };
  const limit = q.limitM ?? ACCESS_LINK_MAX_M;
  const allowed = linkDistance(edges, q, (c) => c === 'ALLOWED', limit);
  if (allowed !== null) return { status: 'VERIFIED', walkM: allowed };
  if (linkDistance(edges, q, (c) => c !== 'VIOLATION', limit) !== null)
    return { status: 'UNVERIFIED', walkM: null };
  if (linkDistance(edges, q, () => true, limit) !== null) return { status: 'BLOCKED', walkM: null };
  return { status: 'UNVERIFIED', walkM: null };
}

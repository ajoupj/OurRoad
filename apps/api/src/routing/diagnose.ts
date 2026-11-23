import {
  UNVERIFIED_SAMPLE_MAX,
  UnverifiedAttribute,
  type UnverifiedSummary,
} from '@modu/contracts';
import type { AreaDecisions } from './allowed-edges.ts';
import type { RoutingArea } from './area.sql.ts';
import {
  buildSearchGraph,
  DESTINATION_VERTEX,
  ORIGIN_VERTEX,
  toCandidate,
  type PathFinder,
  type Snap,
} from './candidates.sql.ts';
import { chooseSnaps } from './snaps.ts';

export type Diagnosis =
  { reason: 'ONLY_UNVERIFIED'; summary: UnverifiedSummary } | { reason: 'ALL_CANDIDATES_VIOLATE' };

export function pickSnap(
  area: RoutingArea,
  candidates: RoutingArea['originSnaps'],
  ok: (edgeId: number) => boolean,
): Snap | null {
  for (const c of candidates) {
    const edge = area.edges.get(c.edgeId);
    if (edge && ok(c.edgeId)) return { ...c, edge };
  }
  return null;
}

export function summarizeUnverified(
  edgeIds: readonly number[],
  area: RoutingArea,
  decisions: AreaDecisions,
): UnverifiedSummary {
  const groupsByAttr = new Map<UnverifiedAttribute, { keys: Set<string>; names: string[] }>();
  const allGroups = new Set<string>();
  const expiredGroups = new Set<string>();
  for (const id of edgeIds) {
    const d = decisions.get(id);
    if (d.allowed) continue;
    const edge = area.edges.get(id);
    const key = edge?.groupKey ?? `edge:${id}`;
    allGroups.add(key);
    if (d.expired) expiredGroups.add(key);
    for (const attr of d.unknownAttributes) {
      const a = UnverifiedAttribute.safeParse(attr);
      if (!a.success) continue;
      const slot = groupsByAttr.get(a.data) ?? { keys: new Set<string>(), names: [] };
      if (!slot.keys.has(key)) {
        slot.keys.add(key);
        const name = edge?.groupName;
        if (name && slot.names.length < UNVERIFIED_SAMPLE_MAX && !slot.names.includes(name))
          slot.names.push(name);
      }
      groupsByAttr.set(a.data, slot);
    }
  }
  return {
    by_attribute: UnverifiedAttribute.options
      .filter((a) => groupsByAttr.has(a))
      .map((a) => ({
        attribute: a,
        edge_group_count: groupsByAttr.get(a)!.keys.size,
        sample_names: groupsByAttr.get(a)!.names,
      })),
    total_edge_group_count: allGroups.size,
    expired_edge_group_count: expiredGroups.size,
  };
}

export async function diagnoseNoRoute(
  finder: PathFinder,
  area: RoutingArea,
  decisions: AreaDecisions,
  allowConnect = false,
): Promise<Diagnosis> {
  const inG = (id: number) => decisions.inDiagnosticGraph(id);
  const pick = chooseSnaps(area, inG, allowConnect);
  if (pick.kind !== 'OK') return { reason: 'ALL_CANDIDATES_VIOLATE' };
  const { origin, destination } = pick.choice;
  const graph = buildSearchGraph(
    [...area.edges.values()].filter((e) => inG(e.id)),
    origin,
    destination,
  );
  const path = await finder(graph.edges, ORIGIN_VERTEX, DESTINATION_VERTEX);
  if (!path) return { reason: 'ALL_CANDIDATES_VIOLATE' };
  const { edgeIds } = toCandidate(path, graph.parts);
  return { reason: 'ONLY_UNVERIFIED', summary: summarizeUnverified(edgeIds, area, decisions) };
}

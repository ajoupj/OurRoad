import { createHash } from 'node:crypto';

export interface OverpassJson {
  osm3s?: { timestamp_osm_base?: string };
  elements: (
    | { type: 'node'; id: number; lat: number; lon: number; tags?: Record<string, string> }
    | { type: 'way'; id: number; nodes: number[]; tags?: Record<string, string> }
    | { type: 'relation'; id: number }
  )[];
}

const ALWAYS = new Set(['footway', 'path', 'pedestrian', 'steps', 'living_street', 'corridor']);
const ROADS = new Set([
  'residential',
  'service',
  'unclassified',
  'tertiary',
  'secondary',
  'primary',
  'track',
  'cycleway',
]);
const NEVER = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'construction',
  'proposed',
  'raceway',
  'bus_guideway',
  'platform',
]);

export type ExcludeReason =
  | 'not-walkable'
  | 'foot-no'
  | 'access-private'
  | 'sidewalk-separate'
  | 'area'
  | 'too-few-nodes'
  | 'missing-node';

export function walkable(tags: Record<string, string> = {}): true | ExcludeReason {
  const hw = tags.highway;
  if (!hw || NEVER.has(hw)) return 'not-walkable';
  if (!ALWAYS.has(hw) && !ROADS.has(hw)) return 'not-walkable';
  if (tags.area === 'yes') return 'area';
  const foot = tags.foot;
  if (foot === 'no' || foot === 'use_sidepath') return 'foot-no';
  const footOk = foot === 'yes' || foot === 'designated' || foot === 'permissive';
  if ((tags.access === 'private' || tags.access === 'no') && !footOk) return 'access-private';
  if (ROADS.has(hw)) {
    const sw = tags.sidewalk ?? tags['sidewalk:both'];
    if (sw === 'separate') return 'sidewalk-separate';
    if (hw === 'cycleway' && !footOk) return 'not-walkable';
  }
  return true;
}

export function inclinePct(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*%?\s*$/.exec(raw);
  return m ? Number(m[1]) : null;
}

export function widthM(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(m|cm)?\s*$/.exec(raw);
  if (!m) return null;
  const v = Number(m[1]);
  return m[2] === 'cm' ? v / 100 : v;
}

export interface GraphNode {
  osmId: number;
  lat: number;
  lng: number;
  crossing: boolean;
  crossingSignal: string | null;
  audio: boolean | null;
}

export interface GraphEdge {
  key: string;
  wayId: number;
  source: number;
  target: number;
  coords: [number, number][];
  highway: string;
  name: string | null;
  isSteps: boolean;
  isCrossing: boolean;
  group: number;
  evidence: { attribute: 'STAIRS' | 'SLOPE' | 'WIDTH'; valueNum: number | null }[];
}

export interface OsmGraph {
  nodes: Map<number, GraphNode>;
  edges: GraphEdge[];
  groups: number;
  observedAt: string | null;
  checksum: string;
  stats: {
    ways_read: number;
    ways_selected: number;
    excluded: Partial<Record<ExcludeReason, number>>;
    footway_sidewalk_ways: number;
    steps_ways: number;
    incline_tagged_ways: number;
    width_tagged_ways: number;
    wheelchair_tagged_ways: number;
    kerb_tagged_nodes: number;
    no_steps_tag_edges: number;
    dangling_nodes: number;
    components: number;
  };
}

export interface Thresholds {
  maxAbsSlopePct: number;
  minWidthM: number;
}

export function buildGraph(json: OverpassJson, t: Thresholds): OsmGraph {
  const nodeById = new Map<number, { lat: number; lon: number; tags?: Record<string, string> }>();
  const ways: { id: number; nodes: number[]; tags: Record<string, string> }[] = [];
  for (const el of json.elements) {
    if (el.type === 'node') nodeById.set(el.id, el);
    else if (el.type === 'way') ways.push({ id: el.id, nodes: el.nodes, tags: el.tags ?? {} });
  }
  const excluded: OsmGraph['stats']['excluded'] = {};
  const ex = (r: ExcludeReason) => (excluded[r] = (excluded[r] ?? 0) + 1);
  const selected = ways.filter((w) => {
    const why: ExcludeReason | true =
      w.nodes.length < 2
        ? 'too-few-nodes'
        : w.nodes.some((n) => !nodeById.has(n))
          ? 'missing-node'
          : walkable(w.tags);
    if (why === true) return true;
    ex(why);
    return false;
  });
  selected.sort((a, b) => a.id - b.id);

  const uses = new Map<number, number>();
  for (const w of selected) for (const n of w.nodes) uses.set(n, (uses.get(n) ?? 0) + 1);
  const isGraphNode = (w: { nodes: number[] }, i: number) =>
    i === 0 ||
    i === w.nodes.length - 1 ||
    (uses.get(w.nodes[i]!) ?? 0) > 1 ||
    nodeById.get(w.nodes[i]!)?.tags?.highway === 'crossing';

  const nodes = new Map<number, GraphNode>();
  const addNode = (id: number) => {
    if (nodes.has(id)) return;
    const n = nodeById.get(id)!;
    const tags = n.tags ?? {};
    nodes.set(id, {
      osmId: id,
      lat: n.lat,
      lng: n.lon,
      crossing: tags.highway === 'crossing',
      crossingSignal:
        tags.highway === 'crossing'
          ? tags.crossing === 'traffic_signals'
            ? 'TRAFFIC_SIGNALS'
            : tags.crossing
              ? tags.crossing.toUpperCase()
              : null
          : null,
      audio:
        tags['traffic_signals:sound'] === 'yes'
          ? true
          : tags['traffic_signals:sound'] === 'no'
            ? false
            : null,
    });
  };

  const edges: GraphEdge[] = [];
  for (const w of selected) {
    const hw = w.tags.highway!;
    const steps = hw === 'steps';
    const slope = inclinePct(w.tags.incline);
    const width = widthM(w.tags.width ?? w.tags['est_width']);
    const evidence: GraphEdge['evidence'] = [];
    if (steps) evidence.push({ attribute: 'STAIRS', valueNum: Number(w.tags.step_count) || null });
    if (slope !== null && Math.abs(slope) > t.maxAbsSlopePct)
      evidence.push({ attribute: 'SLOPE', valueNum: slope });
    if (width !== null && width < t.minWidthM)
      evidence.push({ attribute: 'WIDTH', valueNum: width });
    let start = 0;
    let part = 0;
    for (let i = 1; i < w.nodes.length; i++) {
      if (!isGraphNode(w, i)) continue;
      const ids = w.nodes.slice(start, i + 1);
      addNode(ids[0]!);
      addNode(ids[ids.length - 1]!);
      if (ids[0] !== ids[ids.length - 1] || ids.length > 2) {
        edges.push({
          key: `${w.id}:${part}`,
          wayId: w.id,
          source: ids[0]!,
          target: ids[ids.length - 1]!,
          coords: ids.map((id) => [nodeById.get(id)!.lon, nodeById.get(id)!.lat]),
          highway: hw,
          name: w.tags.name ?? null,
          isSteps: steps,
          isCrossing: w.tags.footway === 'crossing' || hw === 'crossing',
          group: -1,
          evidence,
        });
        part += 1;
      }
      start = i;
    }
  }

  const parent = edges.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const incident = new Map<number, number[]>();
  edges.forEach((e, i) => {
    for (const n of [e.source, e.target]) incident.set(n, [...(incident.get(n) ?? []), i]);
  });
  for (const [, list] of incident) {
    if (list.length !== 2) continue;
    const [a, b] = list as [number, number];
    if (a === b) continue;
    if (edges[a]!.name === edges[b]!.name && edges[a]!.highway === edges[b]!.highway)
      parent[find(a)] = find(b);
  }
  const groupIds = new Map<number, number>();
  edges.forEach((e, i) => {
    const root = find(i);
    if (!groupIds.has(root)) groupIds.set(root, groupIds.size);
    e.group = groupIds.get(root)!;
  });

  const comp = new Map<number, number>();
  const nparent = new Map<number, number>();
  const nfind = (x: number): number => {
    const p = nparent.get(x) ?? x;
    if (p === x) return x;
    const r = nfind(p);
    nparent.set(x, r);
    return r;
  };
  for (const e of edges) nparent.set(nfind(e.source), nfind(e.target));
  for (const id of nodes.keys()) comp.set(nfind(id), 1);
  const dangling = [...incident.values()].filter((l) => l.length === 1).length;

  const stats: OsmGraph['stats'] = {
    ways_read: ways.length,
    ways_selected: selected.length,
    excluded,
    footway_sidewalk_ways: selected.filter((w) => w.tags.footway === 'sidewalk').length,
    steps_ways: selected.filter((w) => w.tags.highway === 'steps').length,
    incline_tagged_ways: selected.filter((w) => w.tags.incline !== undefined).length,
    width_tagged_ways: selected.filter((w) => w.tags.width !== undefined).length,
    wheelchair_tagged_ways: selected.filter((w) => w.tags.wheelchair !== undefined).length,
    kerb_tagged_nodes: [...nodeById.values()].filter((n) => n.tags?.kerb !== undefined).length,
    no_steps_tag_edges: edges.filter((e) => !e.isSteps).length,
    dangling_nodes: dangling,
    components: comp.size,
  };
  const checksum = createHash('sha256')
    .update(JSON.stringify([...selected.map((w) => [w.id, w.nodes, w.tags]), [...nodes.values()]]))
    .digest('hex');
  const ts = json.osm3s?.timestamp_osm_base;
  return {
    nodes,
    edges,
    groups: groupIds.size,
    observedAt: ts ? ts.slice(0, 10) : null,
    checksum,
    stats,
  };
}

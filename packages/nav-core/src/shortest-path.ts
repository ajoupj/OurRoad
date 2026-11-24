export interface GraphEdge {
  id: number;
  source: number;
  target: number;
  cost: number;
  reverseCost: number;
}

export interface PathStep {
  // Starting node of this directed traversal, matching the server route assembler.
  node: number;
  edge: number;
}

class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  get minKey(): number {
    return this.keys[0]!;
  }
  push(key: number, val: number): void {
    const k = this.keys;
    const v = this.vals;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! < key || (k[p] === key && v[p]! <= val)) break;
      k[i] = k[p]!;
      v[i] = v[p]!;
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop(): number {
    const k = this.keys;
    const v = this.vals;
    const topV = v[0]!;
    const lastK = k.pop()!;
    const lastV = v.pop()!;
    const n = k.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        let c = l;
        if (r < n && (k[r]! < k[l]! || (k[r] === k[l] && v[r]! < v[l]!))) c = r;
        if (k[c]! > lastK || (k[c] === lastK && v[c]! >= lastV)) break;
        k[i] = k[c]!;
        v[i] = v[c]!;
        i = c;
      }
      k[i] = lastK;
      v[i] = lastV;
    }
    return topV;
  }
}

type VisitEdge = (to: number, cost: number, edge: number) => void;

// Dense node indices let local graphs reuse their adjacency without rebuilding it for each trip.
export function shortestIndexedPath(
  nodeCount: number,
  src: number,
  dst: number,
  outgoing: (node: number, visit: VisitEdge) => void,
): PathStep[] | null {
  if (src === dst || src < 0 || dst < 0 || src >= nodeCount || dst >= nodeCount) return null;
  const dist = new Float64Array(nodeCount).fill(Infinity);
  const prevNode = new Int32Array(nodeCount).fill(-1);
  const prevEdge = new Float64Array(nodeCount);
  const done = new Uint8Array(nodeCount);
  dist[src] = 0;
  const heap = new MinHeap();
  heap.push(0, src);
  let from = src;
  let distance = 0;
  const visit: VisitEdge = (to, cost, edge) => {
    if (!(cost >= 0) || !Number.isFinite(cost)) return;
    const nextDistance = distance + cost;
    if (nextDistance < dist[to]!) {
      dist[to] = nextDistance;
      prevNode[to] = from;
      prevEdge[to] = edge;
      heap.push(nextDistance, to);
    }
  };
  while (heap.size > 0) {
    const d = heap.minKey;
    const node = heap.pop();
    if (done[node] || d > dist[node]!) continue;
    done[node] = 1;
    if (node === dst) break;
    from = node;
    distance = d;
    outgoing(node, visit);
  }
  if (!Number.isFinite(dist[dst]!)) return null;
  const steps: PathStep[] = [];
  for (let node = dst; node !== src; node = prevNode[node]!) {
    steps.push({ node: prevNode[node]!, edge: prevEdge[node]! });
  }
  steps.reverse();
  return steps;
}

export function shortestPath(
  edges: readonly GraphEdge[],
  from: number,
  to: number,
): PathStep[] | null {
  if (edges.length === 0 || from === to) return null;
  const index = new Map<number, number>();
  const ids: number[] = [];
  const at = (id: number) => {
    let i = index.get(id);
    if (i === undefined) {
      i = ids.length;
      index.set(id, i);
      ids.push(id);
    }
    return i;
  };
  const adj: { to: number; cost: number; edge: number }[][] = [];
  const add = (a: number, b: number, cost: number, edge: number) => {
    if (!(cost >= 0) || !Number.isFinite(cost)) return;
    (adj[a] ??= []).push({ to: b, cost, edge });
  };
  for (const e of edges) {
    const s = at(e.source);
    const t = at(e.target);
    add(s, t, e.cost, e.id);
    add(t, s, e.reverseCost, e.id);
  }
  const src = index.get(from);
  const dst = index.get(to);
  if (src === undefined || dst === undefined) return null;
  const steps = shortestIndexedPath(ids.length, src, dst, (node, visit) => {
    for (const { to, cost, edge } of adj[node] ?? []) visit(to, cost, edge);
  });
  return steps?.map(({ node, edge }) => ({ node: ids[node]!, edge })) ?? null;
}

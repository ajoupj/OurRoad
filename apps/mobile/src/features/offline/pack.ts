import type { WalkRouteStructureKind } from '@modu/contracts';
import { containsPolygon } from '@modu/nav-core';

const MAGIC = 'ORWALK01';
const HEADER_BYTES = 20;
const NODE_BYTES = 8;
const EDGE_BYTES = 22;
const COORD_SCALE = 1_000_000;
const BURDEN_MAGIC = 'ORWBUR01';
const BURDEN_HEADER_BYTES = 44;
const BURDEN_SCORE_SCALE = 1_000;
const MAX_BURDEN_SCORE = 10;
const MAX_BURDEN_COST_INCREASE = 0.2;
const ENV_MAGIC = 'ORWENV01';
const ENV_HEADER_BYTES = 44;
const ENV_EDGE_BYTES = 3;
const TERRAIN_MAGIC = 'ORWTRN01';
const TERRAIN_HEADER_BYTES = 44;

type Point = [lng: number, lat: number];
type Ring = Point[];
type Polygon = Ring[];

export const OfflineEdgeFlag = {
  steps: 0,
  wheelchair: 2,
  crossing: 4,
  signal: 6,
  tactile: 8,
} as const;

function areaPolygons(bytes: Uint8Array): Polygon[] {
  // The pack spec writes a numeric, ASCII GeoJSON geometry without properties.
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 8_192) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 8_192));
  }
  const area = JSON.parse(text) as { type?: string; coordinates?: unknown } | null;
  const polygons: unknown =
    area?.type === 'Polygon'
      ? [area.coordinates]
      : area?.type === 'MultiPolygon'
        ? area.coordinates
        : null;
  if (!Array.isArray(polygons) || polygons.length === 0)
    throw new Error('Invalid offline service area');
  for (const polygon of polygons) {
    if (!Array.isArray(polygon) || polygon.length === 0) throw new Error('Invalid offline polygon');
    for (const ring of polygon) {
      if (
        !Array.isArray(ring) ||
        ring.length < 4 ||
        !ring.every(
          (point: unknown) =>
            Array.isArray(point) &&
            point.length === 2 &&
            point.every(Number.isFinite) &&
            Math.abs(point[0]) <= 180 &&
            Math.abs(point[1]) <= 90,
        )
      )
        throw new Error('Invalid offline polygon ring');
      if (ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1]) {
        throw new Error('Unclosed offline service area ring');
      }
    }
  }
  return polygons as Polygon[];
}

export class OfflineWalkingGraph {
  readonly #edgeStart: number;
  readonly #head: Int32Array;
  readonly #next: Int32Array;
  readonly bounds: { minLng: number; minLat: number; maxLng: number; maxLat: number };

  constructor(
    private readonly view: DataView,
    readonly nodeCount: number,
    readonly edgeCount: number,
    private readonly area: Polygon[],
    private readonly burden?: DataView,
    private readonly environment?: DataView,
    private readonly terrain?: DataView,
    readonly edgeStructures?: ReadonlyMap<number, WalkRouteStructureKind>,
  ) {
    this.#edgeStart = HEADER_BYTES + nodeCount * NODE_BYTES;
    this.#head = new Int32Array(nodeCount).fill(-1);
    this.#next = new Int32Array(edgeCount);
    const bounds = { minLng: Infinity, minLat: Infinity, maxLng: -Infinity, maxLat: -Infinity };
    for (const polygon of area) {
      for (const [lng, lat] of polygon[0]!) {
        bounds.minLng = Math.min(bounds.minLng, lng);
        bounds.maxLng = Math.max(bounds.maxLng, lng);
        bounds.minLat = Math.min(bounds.minLat, lat);
        bounds.maxLat = Math.max(bounds.maxLat, lat);
      }
    }
    this.bounds = bounds;
    for (let node = 0; node < nodeCount; node++) {
      if (Math.abs(this.nodeLng(node)) > 180 || Math.abs(this.nodeLat(node)) > 90) {
        throw new Error('Invalid offline node coordinates');
      }
    }
    for (let edge = edgeCount - 1; edge >= 0; edge--) {
      const from = this.edgeFrom(edge);
      const to = this.edgeTo(edge);
      if (from >= nodeCount || to >= nodeCount || this.edgeLengthM(edge) <= 0) {
        throw new Error('Invalid offline directed edge');
      }
      this.#next[edge] = this.#head[from]!;
      this.#head[from] = edge;
    }
  }

  contains(lng: number, lat: number): boolean {
    const { minLng, minLat, maxLng, maxLat } = this.bounds;
    return (
      lng >= minLng &&
      lng <= maxLng &&
      lat >= minLat &&
      lat <= maxLat &&
      this.area.some((polygon) => containsPolygon(polygon, { lng, lat }))
    );
  }

  nodeLng(node: number): number {
    return this.view.getInt32(HEADER_BYTES + node * NODE_BYTES, true) / COORD_SCALE;
  }
  nodeLat(node: number): number {
    return this.view.getInt32(HEADER_BYTES + node * NODE_BYTES + 4, true) / COORD_SCALE;
  }
  nodePoint(node: number): Point {
    return [this.nodeLng(node), this.nodeLat(node)];
  }
  firstOutgoing(node: number): number {
    return this.#head[node]!;
  }
  nextOutgoing(edge: number): number {
    return this.#next[edge]!;
  }
  edgeFrom(edge: number): number {
    return this.view.getUint32(this.#edgeStart + edge * EDGE_BYTES, true);
  }
  edgeTo(edge: number): number {
    return this.view.getUint32(this.#edgeStart + edge * EDGE_BYTES + 4, true);
  }
  edgeLengthM(edge: number): number {
    return this.view.getUint16(this.#edgeStart + edge * EDGE_BYTES + 8, true) / 10;
  }

  edgeSearchCost(edge: number): number {
    const length = this.edgeLengthM(edge);
    if (!this.burden) return length;
    const quantized = this.burden.getUint16(BURDEN_HEADER_BYTES + edge * 2, true);
    const normalized = quantized / (BURDEN_SCORE_SCALE * MAX_BURDEN_SCORE);
    return length * (1 + normalized * MAX_BURDEN_COST_INCREASE);
  }

  edgeEnvironment(edge: number): { worldcover: number; shade: number; model: number } | undefined {
    if (!this.environment) return undefined;
    const offset = ENV_HEADER_BYTES + edge * ENV_EDGE_BYTES;
    return {
      worldcover: this.environment.getUint8(offset),
      shade: this.environment.getUint8(offset + 1),
      model: this.environment.getUint8(offset + 2),
    };
  }

  edgeSlopePct(edge: number): number | null {
    const value = this.view.getInt16(this.#edgeStart + edge * EDGE_BYTES + 10, true);
    return value === -32_768 ? null : value / 100;
  }

  edgeTerrainSlopePct(edge: number): number | null {
    const value = this.terrain?.getUint8(TERRAIN_HEADER_BYTES + edge);
    return value === undefined || value > 100 ? null : value;
  }

  edgeWidthM(edge: number): number | null {
    const value = this.view.getUint16(this.#edgeStart + edge * EDGE_BYTES + 12, true);
    return value === 65_535 ? null : value / 100;
  }

  edgeKerbCm(edge: number): number | null {
    const value = this.view.getUint16(this.#edgeStart + edge * EDGE_BYTES + 14, true);
    return value === 65_535 ? null : value / 10;
  }

  flag(
    edge: number,
    shift: (typeof OfflineEdgeFlag)[keyof typeof OfflineEdgeFlag],
  ): boolean | null {
    const value =
      (this.view.getUint16(this.#edgeStart + edge * EDGE_BYTES + 16, true) >>> shift) & 3;
    return value === 2 ? true : value === 1 ? false : null;
  }
}

interface AlignedAsset {
  bytes: Uint8Array;
  graphSha256: string;
}

export interface WalkingStructureData {
  graphSha256: string;
  bridgeEdges: readonly number[];
  overpassEdges: readonly number[];
  tunnelEdges: readonly number[];
}

interface AlignedStructures {
  data: WalkingStructureData;
  graphSha256: string;
}

function decodeStructures(asset: AlignedStructures | undefined, edgeCount: number) {
  if (!asset || asset.data.graphSha256 !== asset.graphSha256) return undefined;
  const groups = [
    ['FOOTBRIDGE', asset.data.bridgeEdges],
    ['ROAD_OVERPASS', asset.data.overpassEdges],
    ['PEDESTRIAN_TUNNEL', asset.data.tunnelEdges],
  ] as const;
  const structures = new Map<number, WalkRouteStructureKind>();
  for (const [kind, edges] of groups) {
    if (!Array.isArray(edges)) return undefined;
    for (const edge of edges) {
      if (!Number.isInteger(edge) || edge < 0 || edge >= edgeCount || structures.has(edge)) {
        return undefined;
      }
      structures.set(edge, kind);
    }
  }
  return structures.size ? structures : undefined;
}

function readAlignedHeader(
  asset: AlignedAsset | undefined,
  edgeCount: number,
  magic: string,
  headerBytes: number,
  edgeBytes: number,
): DataView | undefined {
  if (!asset || asset.bytes.length !== headerBytes + edgeCount * edgeBytes) return undefined;
  const { bytes, graphSha256 } = asset;
  if (String.fromCharCode(...bytes.subarray(0, 8)) !== magic) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const hash = Array.from(bytes.subarray(12, headerBytes), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  if (view.getUint32(8, true) !== edgeCount || hash !== graphSha256) return undefined;
  return view;
}

function decodeBurden(asset: AlignedAsset | undefined, edgeCount: number): DataView | undefined {
  const view = readAlignedHeader(asset, edgeCount, BURDEN_MAGIC, BURDEN_HEADER_BYTES, 2);
  if (!view) return undefined;
  for (let offset = BURDEN_HEADER_BYTES; offset < view.byteLength; offset += 2) {
    if (view.getUint16(offset, true) > MAX_BURDEN_SCORE * BURDEN_SCORE_SCALE) return undefined;
  }
  return view;
}

function decodeEnvironment(
  asset: AlignedAsset | undefined,
  edgeCount: number,
): DataView | undefined {
  const view = readAlignedHeader(asset, edgeCount, ENV_MAGIC, ENV_HEADER_BYTES, ENV_EDGE_BYTES);
  if (!view) return undefined;
  for (let offset = ENV_HEADER_BYTES; offset < view.byteLength; offset++) {
    const value = view.getUint8(offset);
    if (value > 100 && value !== 255) return undefined;
  }
  return view;
}

export function decodeWalkingPack(
  bytes: Uint8Array,
  burden?: AlignedAsset,
  environment?: AlignedAsset,
  terrain?: AlignedAsset,
  structures?: AlignedStructures,
): OfflineWalkingGraph {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < HEADER_BYTES || String.fromCharCode(...bytes.subarray(0, 8)) !== MAGIC) {
    throw new Error('Unrecognized offline walking pack');
  }
  const nodeCount = view.getUint32(8, true);
  const edgeCount = view.getUint32(12, true);
  const areaSize = view.getUint32(16, true);
  const areaStart = HEADER_BYTES + nodeCount * NODE_BYTES + edgeCount * EDGE_BYTES;
  if (nodeCount <= 0 || edgeCount <= 0 || areaSize <= 0 || bytes.length !== areaStart + areaSize) {
    throw new Error('Invalid offline walking pack size');
  }
  return new OfflineWalkingGraph(
    view,
    nodeCount,
    edgeCount,
    areaPolygons(bytes.subarray(areaStart)),
    decodeBurden(burden, edgeCount),
    decodeEnvironment(environment, edgeCount),
    readAlignedHeader(terrain, edgeCount, TERRAIN_MAGIC, TERRAIN_HEADER_BYTES, 1),
    decodeStructures(structures, edgeCount),
  );
}

export function containsOfflinePoint(
  graph: OfflineWalkingGraph,
  point: { lat: number; lng: number },
): boolean {
  return graph.contains(point.lng, point.lat);
}

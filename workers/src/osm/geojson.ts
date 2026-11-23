import type { OverpassJson } from './build.ts';

type Position = [number, number] | number[];
interface Feature {
  type: 'Feature';
  id?: string | number;
  properties?: Record<string, unknown> | null;
  geometry?: { type: string; coordinates: unknown } | null;
}
export interface GeoJsonFeatureCollection {
  type: 'FeatureCollection';
  timestamp?: string;
  features: Feature[];
}

export interface GeoJsonConversion {
  json: OverpassJson;
  stats: {
    ways: number;
    tagged_nodes: number;
    vertices_without_osm_id: number;
    coordinate_collisions: number;
    skipped_features: number;
  };
}

export function isGeoJsonFeatureCollection(v: unknown): v is GeoJsonFeatureCollection {
  return (
    typeof v === 'object' &&
    v !== null &&
    (v as { type?: unknown }).type === 'FeatureCollection' &&
    Array.isArray((v as { features?: unknown }).features)
  );
}

const key = (p: Position) => `${Number(p[0]).toFixed(7)},${Number(p[1]).toFixed(7)}`;

function osmRef(f: Feature): { kind: string; id: number } | null {
  const raw = String(f.id ?? f.properties?.['@id'] ?? '');
  const m = /^(node|way|relation)\/(\d+)$/.exec(raw);
  return m ? { kind: m[1]!, id: Number(m[2]) } : null;
}

function tagsOf(f: Feature): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(f.properties ?? {})) {
    if (k.startsWith('@') || v === null || v === undefined || typeof v === 'object') continue;
    out[k] = String(v);
  }
  return out;
}

export function overpassFromGeoJson(fc: GeoJsonFeatureCollection): GeoJsonConversion {
  const nodes = new Map<
    string,
    { id: number; lat: number; lon: number; tags?: Record<string, string> }
  >();
  let synthetic = 0;
  let collisions = 0;
  let skipped = 0;
  let tagged = 0;

  for (const f of fc.features) {
    const ref = osmRef(f);
    if (ref?.kind !== 'node' || f.geometry?.type !== 'Point') continue;
    const p = f.geometry.coordinates as Position;
    const k = key(p);
    const existing = nodes.get(k);
    if (existing) {
      if (existing.id !== ref.id) collisions++;
      continue;
    }
    nodes.set(k, { id: ref.id, lat: Number(p[1]), lon: Number(p[0]), tags: tagsOf(f) });
    tagged++;
  }

  const ways: { type: 'way'; id: number; nodes: number[]; tags: Record<string, string> }[] = [];
  const nodeAt = (p: Position): number => {
    const k = key(p);
    let n = nodes.get(k);
    if (!n) {
      n = { id: -++synthetic, lat: Number(p[1]), lon: Number(p[0]) };
      nodes.set(k, n);
    }
    return n.id;
  };
  for (const f of fc.features) {
    const ref = osmRef(f);
    if (ref?.kind === 'node' && f.geometry?.type === 'Point') continue;
    const g = f.geometry;
    let line: Position[] | null = null;
    if (ref?.kind === 'way' && g?.type === 'LineString') line = g.coordinates as Position[];
    else if (ref?.kind === 'way' && g?.type === 'Polygon')
      line = (g.coordinates as Position[][])[0] ?? null;
    if (!ref || !line || line.length < 2) {
      skipped++;
      continue;
    }
    ways.push({ type: 'way', id: ref.id, nodes: line.map(nodeAt), tags: tagsOf(f) });
  }

  const json: OverpassJson = {
    ...(fc.timestamp ? { osm3s: { timestamp_osm_base: fc.timestamp } } : {}),
    elements: [
      ...[...nodes.values()].map((n) => ({
        type: 'node' as const,
        id: n.id,
        lat: n.lat,
        lon: n.lon,
        ...(n.tags && Object.keys(n.tags).length ? { tags: n.tags } : {}),
      })),
      ...ways,
    ],
  };
  return {
    json,
    stats: {
      ways: ways.length,
      tagged_nodes: tagged,
      vertices_without_osm_id: synthetic,
      coordinate_collisions: collisions,
      skipped_features: skipped,
    },
  };
}

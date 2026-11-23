import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readDbf, readShpPolygons, ringsToWkt, type Ring } from './shapefile.ts';

export const STRUCTURE_LAYER = 'N3A_A0090000';

export type StructureKind = 'OVERPASS' | 'UNDERPASS';
export type StructureSidewalk = 'YES' | 'NO' | 'UNKNOWN';

export interface StructureRecord {
  ufid: string;
  name: string | null;
  kind: StructureKind;
  sidewalk: StructureSidewalk;
  lengthM: number | null;
  wkt: string;
  parts: number;
}

export interface StructureParse {
  files: number;
  rows: number;
  structures: StructureRecord[];
  merged: number;
  rejected: Partial<Record<'no-ufid' | 'unknown-kind' | 'empty-geometry', number>>;
}

const REQUIRED = ['UFID', 'SDWK'] as const;

export function missingStructureColumns(columns: readonly string[]): string[] {
  const have = new Set(columns);
  const miss: string[] = REQUIRED.filter((c) => !have.has(c));
  if (!have.has('DIVI') && !have.has('SCLS')) miss.push('DIVI');
  return miss;
}

export function structureKind(
  divi: string | undefined,
  scls: string | undefined,
): StructureKind | null {
  if (divi === 'OCD001') return 'OVERPASS';
  if (divi === 'OCD002') return 'UNDERPASS';
  if (scls === 'A0093351') return 'OVERPASS';
  if (scls === 'A0093352') return 'UNDERPASS';
  return null;
}

export function structureSidewalk(sdwk: string | undefined): StructureSidewalk {
  if (sdwk === 'OCW001') return 'YES';
  if (sdwk === 'OCW002') return 'NO';
  return 'UNKNOWN';
}

export function findStructureLayers(dirs: readonly string[]): { shp: string; dbf: string }[] {
  const out: { shp: string; dbf: string }[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.toUpperCase() === `${STRUCTURE_LAYER}.SHP`) {
        const base = p.slice(0, -4);
        const dbf = [`${base}.dbf`, `${base}.DBF`].find((f) => existsSync(f));
        if (dbf) out.push({ shp: p, dbf });
      }
    }
  };
  for (const d of dirs) walk(d);
  return out.sort((a, b) => a.shp.localeCompare(b.shp));
}

export function parseStructures(
  layers: readonly { shp: Buffer; dbf: Buffer }[],
  encoding = 'euc-kr',
): StructureParse {
  const byUfid = new Map<string, { attrs: Record<string, string>; rings: Ring[]; parts: number }>();
  const rejected: StructureParse['rejected'] = {};
  let rows = 0;
  let merged = 0;
  for (const layer of layers) {
    const table = readDbf(layer.dbf, encoding);
    const missing = missingStructureColumns(table.fields.map((f) => f.name));
    if (missing.length > 0) {
      const e = new Error('schema-mismatch') as Error & { missing?: string[] };
      e.missing = missing;
      throw e;
    }
    const shapes = readShpPolygons(layer.shp);
    if (shapes.length !== table.rows.length) throw new Error('shp-dbf-count-mismatch');
    const gone = new Set(table.deleted);
    table.rows.forEach((attrs, i) => {
      if (gone.has(i)) return;
      rows += 1;
      const ufid = attrs.UFID?.trim();
      if (!ufid) {
        rejected['no-ufid'] = (rejected['no-ufid'] ?? 0) + 1;
        return;
      }
      const prev = byUfid.get(ufid);
      if (prev) {
        prev.rings.push(...shapes[i]!);
        prev.parts += 1;
        merged += 1;
      } else {
        byUfid.set(ufid, { attrs, rings: [...shapes[i]!], parts: 1 });
      }
    });
  }
  const structures: StructureRecord[] = [];
  for (const [ufid, s] of [...byUfid.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const kind = structureKind(s.attrs.DIVI, s.attrs.SCLS);
    if (!kind) {
      rejected['unknown-kind'] = (rejected['unknown-kind'] ?? 0) + 1;
      continue;
    }
    const wkt = ringsToWkt(s.rings);
    if (!wkt) {
      rejected['empty-geometry'] = (rejected['empty-geometry'] ?? 0) + 1;
      continue;
    }
    const leng = Number(s.attrs.LENG);
    structures.push({
      ufid,
      name: s.attrs.NAME?.trim() ? s.attrs.NAME.trim().slice(0, 60) : null,
      kind,
      sidewalk: structureSidewalk(s.attrs.SDWK),
      lengthM: Number.isFinite(leng) && leng > 0 ? Math.round(leng) : null,
      wkt,
      parts: s.parts,
    });
  }
  return { files: layers.length, rows, structures, merged, rejected };
}

export function loadStructures(dirs: readonly string[], encoding = 'euc-kr'): StructureParse {
  const layers = findStructureLayers(dirs).map((f) => ({
    shp: readFileSync(f.shp),
    dbf: readFileSync(f.dbf),
  }));
  return parseStructures(layers, encoding);
}

export function structureWayIds(text: string): { tunnel: number[]; bridge: number[] } {
  const v = JSON.parse(text) as {
    elements?: { type?: string; id?: number; tags?: Record<string, string> }[];
    features?: { id?: string | number; properties?: Record<string, unknown> | null }[];
  };
  const tunnel = new Set<number>();
  const bridge = new Set<number>();
  const footAllowed = new Set<unknown>(['yes', 'designated', 'permissive']);
  const sidewalkPresent = new Set<unknown>(['yes', 'both', 'left', 'right', 'separate']);
  const sidewalkKeys = ['sidewalk', 'sidewalk:both', 'sidewalk:left', 'sidewalk:right'];
  const take = (id: number, tags: Record<string, unknown>) => {
    if (typeof tags.highway !== 'string') return;
    if (footAllowed.has(tags.foot) || sidewalkKeys.some((key) => sidewalkPresent.has(tags[key]))) {
      return;
    }
    if (typeof tags.tunnel === 'string' && tags.tunnel !== 'no') tunnel.add(id);
    if (typeof tags.bridge === 'string' && tags.bridge !== 'no') bridge.add(id);
  };
  for (const e of v.elements ?? []) {
    if (e.type === 'way' && typeof e.id === 'number' && e.tags) take(e.id, e.tags);
  }
  for (const f of v.features ?? []) {
    const p = f.properties ?? {};
    const raw = typeof p['@id'] === 'string' ? p['@id'] : typeof f.id === 'string' ? f.id : '';
    const m = /^way\/(\d+)$/.exec(raw);
    if (m) take(Number(m[1]), p);
  }
  const sorted = (s: Set<number>) => [...s].sort((a, b) => a - b);
  return { tunnel: sorted(tunnel), bridge: sorted(bridge) };
}

export function structureDigest(s: StructureRecord): string {
  return createHash('sha256')
    .update(JSON.stringify([s.ufid, s.kind, s.sidewalk, s.wkt]))
    .digest('hex')
    .slice(0, 16);
}

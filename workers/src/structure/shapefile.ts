export type Ring = [number, number][];

export interface DbfField {
  name: string;
  type: string;
  length: number;
}

export interface DbfTable {
  fields: DbfField[];
  rows: Record<string, string>[];
  deleted: number[];
}

export function readDbf(buf: Buffer, encoding = 'euc-kr'): DbfTable {
  if (buf.length < 32) throw new Error('dbf-too-short');
  const count = buf.readUInt32LE(4);
  const headerLen = buf.readUInt16LE(8);
  const recordLen = buf.readUInt16LE(10);
  if (headerLen < 33 || headerLen > buf.length || recordLen === 0) {
    throw new Error('dbf-bad-layout');
  }
  if (count > Math.floor((buf.length - headerLen) / recordLen)) {
    throw new Error('dbf-truncated');
  }
  const fields: DbfField[] = [];
  let fieldBytes = 1; // Each record starts with a deletion flag.
  for (let p = 32; p < headerLen - 1 && buf[p] !== 0x0d; p += 32) {
    if (p + 32 >= headerLen) throw new Error('dbf-bad-layout');
    const length = buf[p + 16]!;
    fieldBytes += length;
    fields.push({
      name: buf.toString('latin1', p, p + 11).replace(/\0[\s\S]*$/, ''),
      type: String.fromCharCode(buf[p + 11]!),
      length,
    });
  }
  if (fieldBytes > recordLen) throw new Error('dbf-bad-layout');
  const decoder = new TextDecoder(encoding);
  const rows: Record<string, string>[] = [];
  const deleted: number[] = [];
  for (let i = 0; i < count; i++) {
    const start = headerLen + i * recordLen;
    if (buf[start] === 0x2a) deleted.push(i);
    let p = start + 1;
    const row: Record<string, string> = {};
    for (const f of fields) {
      row[f.name] = decoder
        .decode(buf.subarray(p, p + f.length))
        .replace(/\0/g, '')
        .trim();
      p += f.length;
    }
    rows.push(row);
  }
  return { fields, rows, deleted };
}

export function readShpPolygons(buf: Buffer): Ring[][] {
  if (buf.length < 100 || buf.readInt32BE(0) !== 9994) throw new Error('shp-bad-header');
  const out: Ring[][] = [];
  let p = 100;
  while (p < buf.length) {
    if (p + 8 > buf.length) throw new Error('shp-truncated');
    const contentLen = buf.readInt32BE(p + 4) * 2;
    const c = p + 8;
    const end = c + contentLen;
    if (contentLen < 4) throw new Error('shp-bad-record-length');
    if (end > buf.length) throw new Error('shp-truncated');
    const type = buf.readInt32LE(c);
    if (type === 0) {
      out.push([]);
    } else if (type === 5 || type === 15 || type === 25) {
      if (contentLen < 44) throw new Error('shp-truncated');
      const parts = buf.readInt32LE(c + 36);
      const points = buf.readInt32LE(c + 40);
      const base = c + 44 + parts * 4;
      if (parts < 0 || points < 0 || base + points * 16 > end) {
        throw new Error('shp-bad-polygon-layout');
      }
      const starts = Array.from({ length: parts }, (_, i) => buf.readInt32LE(c + 44 + i * 4));
      const rings: Ring[] = [];
      for (let i = 0; i < parts; i++) {
        const start = starts[i]!;
        const partEnd = i + 1 < parts ? starts[i + 1]! : points;
        if ((i === 0 && start !== 0) || partEnd <= start || partEnd > points) {
          throw new Error('shp-bad-polygon-layout');
        }
        const ring: Ring = [];
        for (let k = start; k < partEnd; k++) {
          ring.push([buf.readDoubleLE(base + k * 16), buf.readDoubleLE(base + k * 16 + 8)]);
        }
        rings.push(ring);
      }
      out.push(rings);
    } else {
      throw new Error(`shp-unsupported-type-${type}`);
    }
    p = end;
  }
  return out;
}

export function signedArea(ring: Ring): number {
  let a = 0;
  for (let i = 0; i + 1 < ring.length; i++) {
    a += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
  }
  return a / 2;
}

function inRing(ring: Ring, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function ringsToWkt(rings: readonly Ring[]): string | null {
  const closed = rings.filter((r) => r.length >= 4);
  if (closed.length === 0) return null;
  let outers = closed.filter((r) => signedArea(r) < 0);
  let holes = closed.filter((r) => signedArea(r) >= 0);
  if (outers.length === 0) {
    outers = closed;
    holes = [];
  }
  const polys = outers.map((o) => ({ outer: o, holes: [] as Ring[] }));
  for (const h of holes) {
    const host = polys.find((pl) => inRing(pl.outer, h[0]![0], h[0]![1]));
    if (host) host.holes.push(h);
  }
  const ring = (r: Ring) => `(${r.map(([x, y]) => `${x} ${y}`).join(', ')})`;
  return `MULTIPOLYGON (${polys.map((pl) => `(${[pl.outer, ...pl.holes].map(ring).join(', ')})`).join(', ')})`;
}

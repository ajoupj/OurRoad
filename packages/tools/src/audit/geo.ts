export type LngLat = [number, number];
const M_PER_DEG_LAT = 111_320;

export function projector(lat0: number) {
  const kx = M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180);
  return (p: LngLat): [number, number] => [p[0] * kx, p[1] * M_PER_DEG_LAT];
}

export function lineLengthM(line: readonly LngLat[]): number {
  if (line.length < 2) return 0;
  const xy = projector(line[0]![1]);
  let s = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = xy(line[i - 1]!);
    const [bx, by] = xy(line[i]!);
    s += Math.hypot(bx - ax, by - ay);
  }
  return s;
}

export function distToSegmentM(
  p: LngLat,
  a: LngLat,
  b: LngLat,
  xy: (q: LngLat) => [number, number],
): number {
  const [px, py] = xy(p);
  const [ax, ay] = xy(a);
  const [bx, by] = xy(b);
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function resample(line: readonly LngLat[], stepM: number): { at: LngLat; len: number }[] {
  if (line.length < 2) return [];
  const xy = projector(line[0]![1]);
  const out: { at: LngLat; len: number }[] = [];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const [ax, ay] = xy(a);
    const [bx, by] = xy(b);
    const seg = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.ceil(seg / stepM));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      out.push({ at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], len: seg / n });
    }
  }
  return out;
}

// Route-condition symbols for the app icon font.
// Drawn on the Material Design Icons 24-unit grid (y grows downward) as signed distance
// fields, traced into outlines and encoded as TrueType glyphs next to the MDI subset.

type Sdf = (x: number, y: number) => number;
type Point = readonly [number, number];

/** Stroke width shared by every symbol so they read as one family at 20–30px. */
const W = 2.2;

const union =
  (...shapes: Sdf[]): Sdf =>
  (x, y) => {
    let d = Infinity;
    for (const s of shapes) d = Math.min(d, s(x, y));
    return d;
  };

function segmentDistance(x: number, y: number, a: Point, b: Point): number {
  const [ax, ay] = a;
  const dx = b[0] - ax;
  const dy = b[1] - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/** Round-capped stroke along a polyline. */
function line(points: readonly Point[], width = W, closed = false): Sdf {
  const segments: [a: Point, b: Point, x0: number, y0: number, x1: number, y1: number][] = [];
  const last = closed ? points.length : points.length - 1;
  for (let i = 0; i < last; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    segments.push([
      a,
      b,
      Math.min(a[0], b[0]),
      Math.min(a[1], b[1]),
      Math.max(a[0], b[0]),
      Math.max(a[1], b[1]),
    ]);
  }
  return (x, y) => {
    let d = Infinity;
    for (const [a, b, x0, y0, x1, y1] of segments) {
      const bx = Math.max(x0 - x, 0, x - x1);
      const by = Math.max(y0 - y, 0, y - y1);
      if (bx * bx + by * by >= d * d) continue;
      d = Math.min(d, segmentDistance(x, y, a, b));
    }
    return d - width / 2;
  };
}

const dot =
  (cx: number, cy: number, r: number): Sdf =>
  (x, y) =>
    Math.hypot(x - cx, y - cy) - r;

const capsule =
  (a: Point, b: Point, r: number): Sdf =>
  (x, y) =>
    segmentDistance(x, y, a, b) - r;

const ellipse =
  (cx: number, cy: number, rx: number, ry: number): Sdf =>
  (x, y) =>
    (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);

const roundRect =
  (cx: number, cy: number, hw: number, hh: number, r: number): Sdf =>
  (x, y) => {
    const qx = Math.abs(x - cx) - (hw - r);
    const qy = Math.abs(y - cy) - (hh - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };

/** Exact signed distance to a simple polygon (negative inside). */
const polygon =
  (points: readonly Point[]): Sdf =>
  (x, y) => {
    let d = Infinity;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i]!;
      const [xj, yj] = points[j]!;
      d = Math.min(d, segmentDistance(x, y, points[i]!, points[j]!));
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside ? -d : d;
  };

/**
 * Band of `width` centred on the boundary of a filled shape. The boundary is traced first:
 * inside a union of overlapping shapes the field is not a true distance, so `abs(shape)`
 * would punch holes where the parts overlap.
 */
function outline(shape: Sdf, width = W): Sdf {
  let band: Sdf | null = null;
  return (x, y) => {
    band ??= union(...trace(shape).map((loop) => line(loop, width, true)));
    return band(x, y);
  };
}

function cubic(p0: Point, p1: Point, p2: Point, p3: Point, steps = 64): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  return out;
}

/** Shaft with an open chevron head at `to`. */
function arrow(from: Point, to: Point, head: number, spread = Math.PI / 4): Sdf {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const bx = (from[0] - to[0]) / len;
  const by = (from[1] - to[1]) / len;
  const arm = (a: number): Point => [
    to[0] + head * (bx * Math.cos(a) - by * Math.sin(a)),
    to[1] + head * (bx * Math.sin(a) + by * Math.cos(a)),
  ];
  return union(line([from, to]), line([arm(spread), to, arm(-spread)]));
}

/** Leafy canopy (union of lobes, drawn as an outline) on a trunk. */
function tree(dy: number, trunkEnd: number): Sdf {
  const canopy = union(
    dot(12, 7.2 + dy, 4.3),
    dot(7.4, 10.6 + dy, 3.6),
    dot(16.6, 10.6 + dy, 3.6),
    dot(9.3, 13.4 + dy, 3.0),
    dot(14.7, 13.4 + dy, 3.0),
  );
  return union(
    outline(canopy),
    line([
      [12, 14.4 + dy],
      [12, trunkEnd],
    ]),
  );
}

/** Perspective crossing stripe: rounded trapezoid from top centre `tx` to bottom centre `bx`. */
function stripe(tx: number, bx: number, top = 5.2, bottom = 18.8, thw = 1.15, bhw = 1.65): Sdf {
  const r = 0.55;
  return (x, y) =>
    polygon([
      [tx - thw + r, top + r],
      [tx + thw - r, top + r],
      [bx + bhw - r, bottom - r],
      [bx - bhw + r, bottom - r],
    ])(x, y) - r;
}

const wheel = (cx: number, cy: number, r: number): Sdf => outline(dot(cx, cy, r));

const ROUTE_SYMBOLS: Readonly<Record<string, Sdf>> = {
  // 계단 회피
  'sym-stairs': line([
    [3, 19],
    [7.5, 19],
    [7.5, 14.5],
    [12, 14.5],
    [12, 10],
    [16.5, 10],
    [16.5, 5.5],
    [21, 5.5],
  ]),
  // 급경사 회피
  'sym-slope': union(
    line(
      [
        [3.6, 20.2],
        [20.4, 20.2],
        [20.4, 11.2],
      ],
      W,
      true,
    ),
    arrow([3.2, 15.2], [16.4, 8.1], 4),
  ),
  // 턱(단차) 회피
  'sym-kerb': union(
    line([
      [2.4, 18.5],
      [12.6, 18.5],
    ]),
    roundRect(17.2, 15.3, 4.6, 4.3, 1),
    wheel(6.4, 13.7, 2.6),
    dot(6.4, 13.7, 0.9),
  ),
  // 좁은 보도 회피
  'sym-narrow': union(
    line([
      [12, 4.5],
      [12, 19.5],
    ]),
    arrow([2.6, 12], [8.6, 12], 3.6),
    arrow([21.4, 12], [15.4, 12], 3.6),
  ),
  // 점자블록
  'sym-tactile': union(
    ...[5.6, 12, 18.4].flatMap((y) => [5.6, 12, 18.4].map((x) => dot(x, y, 2.05))),
  ),
  // 횡단보도 적게
  'sym-crossing': union(
    stripe(6.1, 3.3),
    stripe(10.05, 9.1),
    stripe(13.95, 14.9),
    stripe(17.9, 20.7),
  ),
  // 열환경
  'sym-heat': union(
    outline(union(capsule([12, 5], [12, 13.4], 2.5), dot(12, 17, 3.9))),
    dot(12, 17, 1.8),
  ),
  // 녹지
  'sym-green': tree(-0.4, 21.2),
  // 그늘 — 나무와 바닥 그림자(sym-shade-ground)를 겹쳐 그린다
  'sym-shade': tree(-1.4, 19.6),
  'sym-shade-ground': ellipse(12, 20.1, 8.8, 2.3),
  // 쉼터
  'sym-rest': union(
    outline(roundRect(12, 7.6, 7, 2.6, 1.6)),
    line([
      [5, 9],
      [5, 19.6],
    ]),
    line([
      [19, 9],
      [19, 19.6],
    ]),
    line([
      [2.6, 14],
      [21.4, 14],
    ]),
  ),
  // 쉴 곳 자주 — 길 위에 일정한 간격으로 놓인 쉼터
  'sym-rest-spacing': union(
    line([
      [1.8, 17.8],
      [22.2, 17.8],
    ]),
    ...[6.4, 17.6].map((x) =>
      line([
        [x - 2.1, 17.8],
        [x - 2.1, 12.2],
        [x + 2.1, 12.2],
        [x + 2.1, 17.8],
      ]),
    ),
    line([
      [3.2, 12.2],
      [9.6, 12.2],
    ]),
    line([
      [14.4, 12.2],
      [20.8, 12.2],
    ]),
    dot(12, 12.2, 1.2),
  ),
  // 완만한 길
  'sym-gentle': line(cubic([3.6, 19.4], [8.6, 9.2], [14.8, 17.8], [20.4, 5.6])),
  // 고른 노면
  'sym-smooth': union(
    line([
      [2.6, 19],
      [21.4, 19],
    ]),
    wheel(14, 13.4, 3.4),
    dot(14, 13.4, 1.1),
    line([
      [2.8, 10.8],
      [6.8, 10.8],
    ]),
    line([
      [3.8, 14.6],
      [7.2, 14.6],
    ]),
  ),
  // 기본 경로: 최단 거리
  'sym-shortest': union(
    wheel(5.2, 18.8, 2.2),
    dot(18.8, 5.2, 2.9),
    line([
      [7.53, 16.47],
      [18.8, 5.2],
    ]),
  ),
  // 기본 경로: 최소 시간
  'sym-fastest': union(
    wheel(12, 13.2, 7.4),
    line([
      [12, 13.2],
      [12, 8.6],
    ]),
    line([
      [12, 13.2],
      [15.4, 15.2],
    ]),
    line([
      [9.8, 2.4],
      [14.2, 2.4],
    ]),
    line([
      [12, 2.4],
      [12, 4.8],
    ]),
  ),
};

/** First code point of the custom symbols, far from the MDI private-use range. */
export const SYMBOL_CODEPOINT_BASE = 0xff000;

export const symbolCodepoints = (): Record<string, number> =>
  Object.fromEntries(Object.keys(ROUTE_SYMBOLS).map((n, i) => [n, SYMBOL_CODEPOINT_BASE + i]));

// ---------------------------------------------------------------- tracing

const STEP = 1 / 24;
const MIN = -1;
const CELLS = Math.round(26 / STEP);
const TOLERANCE = 0.02;

type Loop = Point[];

function trace(shape: Sdf): Loop[] {
  const n = CELLS + 1;
  const v = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) v[j * n + i] = shape(MIN + i * STEP, MIN + j * STEP);
  }
  const at = (i: number, j: number) => v[j * n + i]!;
  const points = new Map<string, Point>();
  const links = new Map<string, string[]>();
  const crossing = (
    key: string,
    a: number,
    b: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
  ) => {
    if (!points.has(key)) {
      const t = a / (a - b);
      points.set(key, [MIN + (ax + t * (bx - ax)) * STEP, MIN + (ay + t * (by - ay)) * STEP]);
    }
    return key;
  };
  const link = (p: string, q: string) => {
    links.set(p, [...(links.get(p) ?? []), q]);
    links.set(q, [...(links.get(q) ?? []), p]);
  };
  for (let j = 0; j < CELLS; j++) {
    for (let i = 0; i < CELLS; i++) {
      const a = at(i, j);
      const b = at(i + 1, j);
      const c = at(i + 1, j + 1);
      const d = at(i, j + 1);
      const index = (a < 0 ? 1 : 0) | (b < 0 ? 2 : 0) | (c < 0 ? 4 : 0) | (d < 0 ? 8 : 0);
      if (index === 0 || index === 15) continue;
      const top = () => crossing(`h${i},${j}`, a, b, i, j, i + 1, j);
      const right = () => crossing(`v${i + 1},${j}`, b, c, i + 1, j, i + 1, j + 1);
      const bottom = () => crossing(`h${i},${j + 1}`, d, c, i, j + 1, i + 1, j + 1);
      const left = () => crossing(`v${i},${j}`, a, d, i, j, i, j + 1);
      const centreInside = (a + b + c + d) / 4 < 0;
      switch (index) {
        case 1:
        case 14:
          link(left(), top());
          break;
        case 2:
        case 13:
          link(top(), right());
          break;
        case 3:
        case 12:
          link(left(), right());
          break;
        case 4:
        case 11:
          link(right(), bottom());
          break;
        case 6:
        case 9:
          link(top(), bottom());
          break;
        case 7:
        case 8:
          link(left(), bottom());
          break;
        case 5:
          if (centreInside) {
            link(left(), bottom());
            link(top(), right());
          } else {
            link(left(), top());
            link(right(), bottom());
          }
          break;
        case 10:
          if (centreInside) {
            link(left(), top());
            link(right(), bottom());
          } else {
            link(top(), right());
            link(left(), bottom());
          }
          break;
      }
    }
  }
  const seen = new Set<string>();
  const loops: Loop[] = [];
  for (const start of links.keys()) {
    if (seen.has(start)) continue;
    const loop: Point[] = [];
    let prev = '';
    let cur = start;
    while (!seen.has(cur)) {
      seen.add(cur);
      loop.push(points.get(cur)!);
      const next = links.get(cur)!.find((k) => k !== prev && !seen.has(k));
      if (!next) break;
      prev = cur;
      cur = next;
    }
    if (loop.length >= 3) loops.push(simplifyClosed(loop));
  }
  return loops;
}

function simplify(points: readonly Point[], tolerance: number): Point[] {
  if (points.length < 3) return [...points];
  const first = points[0]!;
  const last = points.at(-1)!;
  let index = -1;
  let max = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = segmentDistance(points[i]![0], points[i]![1], first, last);
    if (d > max) {
      max = d;
      index = i;
    }
  }
  if (max <= tolerance) return [first, last];
  return [
    ...simplify(points.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplify(points.slice(index), tolerance),
  ];
}

function simplifyClosed(loop: Loop): Loop {
  let far = 0;
  let max = -1;
  for (let i = 1; i < loop.length; i++) {
    const d = Math.hypot(loop[i]![0] - loop[0]![0], loop[i]![1] - loop[0]![1]);
    if (d > max) {
      max = d;
      far = i;
    }
  }
  const a = simplify([...loop.slice(0, far + 1)], TOLERANCE);
  const b = simplify([...loop.slice(far), loop[0]!], TOLERANCE);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

// ---------------------------------------------------------------- encoding

const UNITS = 512 / 24;
const DESCENT = 64;

const area = (loop: readonly Point[]) =>
  loop.reduce((sum, [x, y], i) => {
    const [nx, ny] = loop[(i + 1) % loop.length]!;
    return sum + x * ny - nx * y;
  }, 0);

function contains(loop: readonly Point[], [x, y]: Point): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [xi, yi] = loop[i]!;
    const [xj, yj] = loop[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Font-unit contours, outer clockwise and holes counter-clockwise (y up). */
function symbolContours(name: string): Point[][] {
  const shape = ROUTE_SYMBOLS[name];
  if (!shape) throw new Error(`정의되지 않은 심볼: ${name}`);
  const loops = trace(shape).map((loop) => {
    const out: Point[] = [];
    for (const [x, y] of loop) {
      const p: Point = [Math.round(x * UNITS), Math.round(512 - DESCENT - y * UNITS)];
      const prev = out.at(-1);
      if (!prev || prev[0] !== p[0] || prev[1] !== p[1]) out.push(p);
    }
    if (out.length > 1 && out[0]![0] === out.at(-1)![0] && out[0]![1] === out.at(-1)![1]) out.pop();
    return out;
  });
  return loops
    .filter((l) => l.length >= 3)
    .map((loop, i, all) => {
      const depth = all.filter((other, k) => k !== i && contains(other, loop[0]!)).length;
      const clockwise = area(loop) < 0;
      return clockwise === (depth % 2 === 0) ? loop : [...loop].reverse();
    });
}

export interface EncodedGlyph {
  data: Buffer;
  advance: number;
  lsb: number;
  points: number;
  contours: number;
}

/** TrueType simple glyph with on-curve points only and no hinting instructions. */
export function encodeSymbol(name: string): EncodedGlyph {
  const contours = symbolContours(name);
  const pts = contours.flat();
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [xMin, yMin, xMax, yMax] = [
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys),
  ];
  const header = Buffer.alloc(10 + contours.length * 2 + 2);
  header.writeInt16BE(contours.length, 0);
  header.writeInt16BE(xMin, 2);
  header.writeInt16BE(yMin, 4);
  header.writeInt16BE(xMax, 6);
  header.writeInt16BE(yMax, 8);
  let end = -1;
  contours.forEach((c, i) => {
    end += c.length;
    header.writeUInt16BE(end, 10 + i * 2);
  });
  const flags: number[] = [];
  const xBytes: number[] = [];
  const yBytes: number[] = [];
  let px = 0;
  let py = 0;
  const put = (delta: number, out: number[], short: number, same: number): number => {
    if (delta === 0) return same;
    if (Math.abs(delta) < 256) {
      out.push(Math.abs(delta));
      return short | (delta > 0 ? same : 0);
    }
    out.push((delta >> 8) & 0xff, delta & 0xff);
    return 0;
  };
  for (const [x, y] of pts) {
    let flag = 0x01;
    flag |= put(x - px, xBytes, 0x02, 0x10);
    flag |= put(y - py, yBytes, 0x04, 0x20);
    flags.push(flag);
    px = x;
    py = y;
  }
  return {
    data: Buffer.concat([header, Buffer.from(flags), Buffer.from(xBytes), Buffer.from(yBytes)]),
    advance: 512,
    lsb: xMin,
    points: pts.length,
    contours: contours.length,
  };
}

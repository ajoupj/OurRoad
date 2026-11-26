import {
  BLOCKED_SEGMENT_COORDS_MAX,
  BLOCKED_SEGMENT_MAX,
  CONDITION_VIOLATION_MAX,
  EvidenceSourceType,
  HOT_SPAN_MAX,
  type ConditionViolation,
  type RouteConnector,
  UNVERIFIED_SPAN_COORDS_MAX,
  UNVERIFIED_SPAN_MAX,
  type UnverifiedSpan,
  type BlockedReason,
  type ConstraintKey,
  type EvidenceAttribute,
  type FacilityType,
  type WalkRoute,
  type WalkRouteRequest,
  type WalkRouteResponse,
} from '@modu/contracts';
import {
  CONSTRAINT_ATTRIBUTE,
  confirmedRows,
  effectiveValidUntil,
  estimateDurationS,
  maxRestGapM,
  preferenceScore,
  rankRoutes,
  ROUTE_LEVEL_UNVERIFIED_WEIGHT,
  TIRED_DETOUR_CAP,
  TIRED_SPEED_FACTOR,
  type EvalPolicy,
  type EvidenceRow,
} from '@modu/core';
import { buildManeuvers, routeCrossingSpans, type ManeuverSegment } from '@modu/nav-core';
import type { RoutingArea } from './area.sql.ts';
import { ORIGIN_VERTEX } from './candidates.sql.ts';
import { RELAXED_VIOLATION_WEIGHT, type PlanContext, type PlannedRoute } from './plan-walk.ts';
import { ulid } from '../platform/ids.ts';
import { isoSeconds } from '../platform/ids.ts';

type LngLat = [number, number];

export const REST_RADIUS_M = 50;
export const BLOCKED_RADIUS_M = 150;
const REST_TYPES: FacilityType[] = ['REST_AREA', 'SHELTER'];
const PAVED = /^PAVED/;
const SURFACE_ROUGHNESS = ['PAVED_SMOOTH', 'OTHER', 'PAVED_UNEVEN', 'BLOCK_DAMAGED', 'GRAVEL'];
const TACTILE_SEVERITY = ['PRESENT', 'ABSENT', 'DAMAGED'] as const;
const ROUGH_SURFACES = new Set(['PAVED_UNEVEN', 'BLOCK_DAMAGED', 'GRAVEL']);

const GEOM_SQL = `
select s.r::int as r,
  st_asgeojson(
    case when s.f <= s.t then st_linesubstring(pe.geom, s.f, s.t)
         else st_reverse(st_linesubstring(pe.geom, s.t, s.f)) end, 7) as gj
from unnest($1::int[], $2::bigint[], $3::float8[], $4::float8[]) with ordinality as s(r, id, f, t, n)
join core.ped_edge pe on pe.id = s.id
order by s.n`;

const REST_SQL = `
with line as materialized (
  select l.n::int - 1 as r, x.g, x.g::geography as gg
  from unnest($1::text[]) with ordinality as l(gj, n)
  cross join lateral (select st_setsrid(st_geomfromgeojson(l.gj), 4326) as g) x
)
select line.r, near.public_id, near.type, near.name, near.verified_at, near.frac
from line
cross join lateral (
  select f.public_id, f.type, f.name, to_char(f.verified_at, 'YYYY-MM-DD') as verified_at,
    st_linelocatepoint(line.g, f.geom) as frac
  from core.facility f
  where f.status = 'ACTIVE' and f.verified_at is not null and f.type = any($3::text[])
    and st_dwithin(f.geom::geography, line.gg, $2)
  offset 0
) near
order by line.r, near.frac, near.public_id`;

const envSql = (a: number, b: number) => `
with s as (select * from unnest($${a}::bigint[], $${b}::float8[]) as s(edge_id, len)),
latest as (
  select distinct on (m.edge_id, m.metric) m.edge_id, m.metric, m.value, m.percentile, m.observed_date_to
  from core.edge_env_metric m
  where m.edge_id = any($${a}::bigint[]) and m.metric in ('LST_C', 'NDVI', 'SHADE_PCT', 'CANOPY_PCT')
    and m.percentile is not null
  order by m.edge_id, m.metric, m.created_at desc
)
select l.metric, sum(l.percentile * s.len) / nullif(sum(s.len), 0) as p,
  sum(l.value * s.len) / nullif(sum(s.len), 0) as v,
  to_char(max(l.observed_date_to), 'YYYY-MM-DD') as d
from latest l join s on s.edge_id = l.edge_id
group by l.metric`;

const HOT_SQL = `
select distinct on (m.edge_id) m.edge_id::int as id
from core.edge_env_metric m
where m.edge_id = any($1::bigint[]) and m.metric = 'LST_C' and m.percentile >= $2
order by m.edge_id, m.created_at desc`;

export const HOT_PERCENTILE = 0.8;
export const HOT_SPAN_MIN_M = 20;

const BLOCKED_SQL = `
with ref as (select st_setsrid(st_geomfromgeojson($1), 4326) as g)
select pe.id::int as id, st_asgeojson(st_simplifypreservetopology(pe.geom, 0.000005), 7) as gj
from core.ped_edge pe cross join ref
where pe.id = any($2::bigint[]) and st_dwithin(pe.geom::geography, ref.g::geography, $3)
order by st_distance(pe.geom::geography, ref.g::geography), pe.id
limit $4`;

function coordsOf(geojson: string): LngLat[] {
  const g = JSON.parse(geojson) as { type: string; coordinates: unknown };
  if (g.type === 'Point') {
    const p = g.coordinates as LngLat;
    return [p, p];
  }
  return g.coordinates as LngLat[];
}

function capCoords(coords: LngLat[], max: number): LngLat[] {
  if (coords.length <= max) return coords;
  const out: LngLat[] = [];
  for (let i = 0; i < max; i++)
    out.push(coords[Math.round((i * (coords.length - 1)) / (max - 1))]!);
  return out;
}

async function segmentCoordsAll(
  db: PlanContext['db'],
  routes: readonly PlannedRoute[],
): Promise<LngLat[][][]> {
  const out: LngLat[][][] = routes.map(() => []);
  const r: number[] = [];
  const ids: number[] = [];
  const from: number[] = [];
  const to: number[] = [];
  routes.forEach((route, i) => {
    for (const s of route.segments) {
      r.push(i);
      ids.push(s.edgeId);
      from.push(s.from);
      to.push(s.to);
    }
  });
  if (ids.length === 0) return out;
  const { rows } = await db.query<{ r: number; gj: string }>(GEOM_SQL, [r, ids, from, to]);
  for (const row of rows) out[row.r]!.push(coordsOf(row.gj));
  return out;
}

function lineM(a: LngLat, b: LngLat): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function routeConnectors(
  connect: { origin: boolean; destination: boolean },
  req: Pick<WalkRouteRequest, 'origin' | 'destination'>,
  coords: readonly LngLat[][],
): { head: LngLat[] | null; tail: LngLat[] | null; lengthM: number } {
  const first = coords[0]?.[0];
  const last = coords.at(-1)?.at(-1);
  const head: LngLat[] | null =
    connect.origin && first ? [[req.origin.lng, req.origin.lat], first] : null;
  const tail: LngLat[] | null =
    connect.destination && last ? [last, [req.destination.lng, req.destination.lat]] : null;
  const lengthM = (head ? lineM(head[0]!, head[1]!) : 0) + (tail ? lineM(tail[0]!, tail[1]!) : 0);
  return { head, tail, lengthM };
}

export function unverifiedSpans(
  parts: readonly { coords: LngLat[]; lengthM: number; verified: boolean; violation?: boolean }[],
): UnverifiedSpan[] {
  const spans: UnverifiedSpan[] = [];
  let at = 0;
  let run: { start: number; coords: LngLat[][] } | null = null;
  const close = (end: number) => {
    if (!run) return;
    const line = capCoords(joinCoords(run.coords), UNVERIFIED_SPAN_COORDS_MAX);
    if (spans.length < UNVERIFIED_SPAN_MAX)
      spans.push({
        start_m: Math.floor(run.start),
        end_m: Math.max(Math.floor(run.start), Math.round(end)),
        geometry: { type: 'LineString', coordinates: line },
      });
    run = null;
  };
  for (const p of parts) {
    if (!p.verified && !p.violation) {
      run ??= { start: at, coords: [] };
      run.coords.push(p.coords);
    } else close(at);
    at += p.lengthM;
  }
  close(at);
  return spans;
}

export function conditionViolationSpans(
  parts: readonly {
    coords: LngLat[];
    lengthM: number;
    edgeId: number | null;
    constraints: readonly ConstraintKey[];
    sources:
      | readonly EvidenceSourceType[]
      | ((constraint: ConstraintKey) => readonly EvidenceSourceType[]);
  }[],
): { items: ConditionViolation[]; edgeIds: number[] } {
  const items: ConditionViolation[] = [];
  const edgeIds = new Set<number>();
  const keys = [...new Set(parts.flatMap((p) => p.constraints))].sort();
  for (const c of keys) {
    let at = 0;
    let run: { start: number; coords: LngLat[][]; sources: Set<EvidenceSourceType> } | null = null;
    const close = (end: number) => {
      if (!run) return;
      items.push({
        constraint: c,
        start_m: Math.floor(run.start),
        end_m: Math.max(Math.floor(run.start), Math.round(end)),
        source_types: [...run.sources].sort(),
        geometry: {
          type: 'LineString',
          coordinates: capCoords(joinCoords(run.coords), UNVERIFIED_SPAN_COORDS_MAX),
        },
      });
      run = null;
    };
    for (const p of parts) {
      if (p.constraints.includes(c)) {
        run ??= { start: at, coords: [], sources: new Set() };
        run.coords.push(p.coords);
        for (const src of typeof p.sources === 'function' ? p.sources(c) : p.sources)
          run.sources.add(src);
        if (p.edgeId !== null) edgeIds.add(p.edgeId);
      } else close(at);
      at += p.lengthM;
    }
    close(at);
  }
  items.sort((a, b) => a.start_m - b.start_m || a.constraint.localeCompare(b.constraint));
  return { items, edgeIds: [...edgeIds] };
}

function violationSources(
  evidence: readonly EvidenceRow[],
  constraints: readonly ConstraintKey[],
  today: string,
  policy: EvalPolicy,
): EvidenceSourceType[] {
  const out = new Set<EvidenceSourceType>();
  for (const c of constraints) {
    const attr = CONSTRAINT_ATTRIBUTE[c];
    for (const x of confirmedRows(evidence, attr, today, policy))
      if (x.status === 'CONFIRMED_VIOLATION') out.add(x.row.sourceType);
    if (out.size === 0)
      for (const r of evidence)
        if (r.attribute === attr && r.status === 'CONFIRMED_VIOLATION') out.add(r.sourceType);
  }
  return [...out];
}

function joinCoords(parts: LngLat[][]): LngLat[] {
  const out: LngLat[] = [];
  for (const p of parts) {
    for (const c of p) {
      const last = out.at(-1);
      if (!last || last[0] !== c[0] || last[1] !== c[1]) out.push(c);
    }
  }
  if (out.length === 1) out.push(out[0]!);
  return out;
}

type SegmentAttributes = WalkRoute['segment_attributes'][number];

const dateOf = (r: EvidenceRow) => r.verifiedAt ?? r.observedAt;

function latestValueText(rows: { row: EvidenceRow }[]): string | null {
  const withText = rows.filter((x) => x.row.valueText);
  if (withText.length === 0) return null;
  return withText.reduce((a, b) => (dateOf(b.row) > dateOf(a.row) ? b : a)).row.valueText!;
}

function numericExtreme(
  ev: readonly EvidenceRow[],
  attr: EvidenceAttribute,
  today: string,
  policy: EvalPolicy,
  pick: (vals: number[]) => number,
): number | null {
  const vals = confirmedRows(ev, attr, today, policy)
    .map((x) => x.row.valueNum)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  return vals.length ? pick(vals) : null;
}

export function segmentAttributes(
  route: Pick<PlannedRoute, 'edgeIds'>,
  area: RoutingArea,
  today: string,
  policy: EvalPolicy,
): SegmentAttributes[] {
  const groups = new Map<string, number[]>();
  for (const id of route.edgeIds) {
    const key = area.edges.get(id)?.groupKey ?? `edge:${id}`;
    const list = groups.get(key) ?? [];
    if (!list.includes(id)) list.push(id);
    groups.set(key, list);
  }
  const out: SegmentAttributes[] = [];
  for (const ids of groups.values()) {
    const first = area.edges.get(ids[0]!);
    const evs = ids.map((id) => area.evidence.get(id) ?? []);
    const all = <T>(vals: (T | null)[]): T[] | null =>
      vals.every((v) => v !== null) ? (vals as T[]) : null;

    const stairsPer = evs.map((ev) => {
      const rows = confirmedRows(ev, 'STAIRS', today, policy);
      if (rows.some((x) => x.status === 'CONFIRMED_VIOLATION')) return 'PRESENT' as const;
      return rows.length ? ('NONE' as const) : ('UNKNOWN' as const);
    });
    const stairs = stairsPer.includes('PRESENT')
      ? 'PRESENT'
      : stairsPer.every((s) => s === 'NONE')
        ? 'NONE'
        : 'UNKNOWN';

    const slope = all(
      evs.map((ev) =>
        numericExtreme(ev, 'SLOPE', today, policy, (v) => Math.max(...v.map(Math.abs))),
      ),
    );
    const kerb = all(
      evs.map((ev) => numericExtreme(ev, 'KERB', today, policy, (v) => Math.max(...v))),
    );
    const width = all(
      evs.map((ev) => numericExtreme(ev, 'WIDTH', today, policy, (v) => Math.min(...v))),
    );

    const surfaces = all(
      evs.map((ev) => latestValueText(confirmedRows(ev, 'SURFACE', today, policy))),
    );
    const surface = surfaces
      ? surfaces.reduce((a, b) =>
          SURFACE_ROUGHNESS.indexOf(b) > SURFACE_ROUGHNESS.indexOf(a) ? b : a,
        )
      : null;

    const tactiles = all(
      evs.map((ev) => latestValueText(confirmedRows(ev, 'TACTILE', today, policy))),
    );
    const tactileKnown =
      tactiles && tactiles.every((v) => (TACTILE_SEVERITY as readonly string[]).includes(v))
        ? (tactiles as (typeof TACTILE_SEVERITY)[number][])
        : null;
    const tactile = tactileKnown
      ? tactileKnown.reduce((a, b) =>
          TACTILE_SEVERITY.indexOf(b) > TACTILE_SEVERITY.indexOf(a) ? b : a,
        )
      : 'UNKNOWN';

    const passDates = all(
      evs.map((ev) => {
        const ok = confirmedRows(ev, 'PASSABLE', today, policy).filter(
          (x) => x.status === 'CONFIRMED_OK',
        );
        return ok.length
          ? ok
              .map((x) => dateOf(x.row))
              .sort()
              .at(-1)!
          : null;
      }),
    );
    const verifiedAt = passDates ? passDates.sort()[0]! : null;

    const sources = new Set<string>();
    for (const ev of evs) {
      for (const attr of ['PASSABLE', 'STAIRS', 'SLOPE', 'KERB', 'WIDTH'] as const) {
        for (const x of confirmedRows(ev, attr, today, policy)) sources.add(x.row.sourceType);
      }
    }
    const cautions: SegmentAttributes['caution_flags'] = [];
    if (tactile === 'DAMAGED' || tactile === 'ABSENT') cautions.push('TACTILE_CHECK');
    if (surface && ROUGH_SURFACES.has(surface)) cautions.push('SURFACE_ROUGH');

    out.push({
      edge_group_id: first?.groupPublicId ?? null,
      name: first?.groupName ?? null,
      stairs,
      max_abs_slope_pct: slope ? Math.max(...slope) : null,
      max_kerb_cm: kerb ? Math.max(...kerb) : null,
      min_width_m: width ? Math.min(...width) : null,
      surface,
      tactile_paving: tactile,
      verified_at: verifiedAt,
      source_types: EvidenceSourceType.options.filter((t) => sources.has(t)),
      osm_hint: null,
      caution_flags: cautions,
    });
  }
  return out;
}

export interface RouteMetrics {
  tactileRatio: number;
  smoothRatio: number;
  maxSlopePct: number | null;
}

export function routeMetrics(
  route: Pick<PlannedRoute, 'segments' | 'distanceM'>,
  area: RoutingArea,
  today: string,
  policy: EvalPolicy,
): RouteMetrics {
  let tactile = 0;
  let smooth = 0;
  let maxSlope: number | null = 0;
  for (const s of route.segments) {
    const ev = area.evidence.get(s.edgeId) ?? [];
    if (latestValueText(confirmedRows(ev, 'TACTILE', today, policy)) === 'PRESENT')
      tactile += s.lengthM;
    if (latestValueText(confirmedRows(ev, 'SURFACE', today, policy)) === 'PAVED_SMOOTH')
      smooth += s.lengthM;
    const slope = numericExtreme(ev, 'SLOPE', today, policy, (v) => Math.max(...v.map(Math.abs)));
    maxSlope = slope === null || maxSlope === null ? null : Math.max(maxSlope, slope);
  }
  const total = route.distanceM > 0 ? route.distanceM : 0;
  return {
    tactileRatio: total > 0 ? tactile / total : 0,
    smoothRatio: total > 0 ? smooth / total : 0,
    maxSlopePct: route.segments.length === 0 ? null : maxSlope,
  };
}

export function pavedRatio(
  route: Pick<PlannedRoute, 'segments' | 'distanceM'>,
  area: RoutingArea,
  today: string,
  policy: EvalPolicy,
): number {
  if (route.distanceM <= 0) return 0;
  let paved = 0;
  for (const s of route.segments) {
    const v = latestValueText(
      confirmedRows(area.evidence.get(s.edgeId) ?? [], 'SURFACE', today, policy),
    );
    if (v && PAVED.test(v)) paved += s.lengthM;
  }
  return paved / route.distanceM;
}

const ALWAYS_BLOCK: [EvidenceAttribute, BlockedReason][] = [
  ['PASSABLE', 'IMPASSABLE'],
  ['CONSTRUCTION', 'CONSTRUCTION'],
  ['DISCONTINUITY', 'DISCONTINUITY'],
];
const CONSTRAINT_REASON: Record<ConstraintKey, BlockedReason> = {
  AVOID_STAIRS: 'STAIRS',
  AVOID_STEEP_SLOPE: 'STEEP_SLOPE',
  AVOID_KERB: 'KERB',
  AVOID_NARROW: 'NARROW',
};

export function blockReason(
  evidence: readonly EvidenceRow[],
  constraints: readonly ConstraintKey[],
  today: string,
  policy: EvalPolicy,
): { reason: BlockedReason; until: string | null; verifiedAt: string } | null {
  const order: [EvidenceAttribute, BlockedReason][] = [
    ...ALWAYS_BLOCK,
    ...constraints.map((c): [EvidenceAttribute, BlockedReason] => [
      CONSTRAINT_ATTRIBUTE[c],
      CONSTRAINT_REASON[c],
    ]),
  ];
  for (const [attr, reason] of order) {
    const rows = confirmedRows(evidence, attr, today, policy).filter(
      (x) => x.status === 'CONFIRMED_VIOLATION',
    );
    if (rows.length === 0) continue;
    const row = rows.reduce((a, b) => (dateOf(b.row) > dateOf(a.row) ? b : a)).row;
    return {
      reason,
      until: effectiveValidUntil(row, policy.validityDays),
      verifiedAt: dateOf(row),
    };
  }
  return null;
}

interface RouteExtras {
  route: PlannedRoute;
  coords: LngLat[][];
  head: LngLat[] | null;
  tail: LngLat[] | null;
  totalM: number;
  metrics: RouteMetrics | null;
  rest: WalkRoute['rest_facilities'];
  environment: WalkRoute['environment'];
  durationS: number;
  paved: number;
  unverifiedM: number;
  violationM: number;
  connectM: number;
}

export function dedupeRestFacilities(
  items: readonly WalkRoute['rest_facilities'][number][],
): WalkRoute['rest_facilities'] {
  const out: WalkRoute['rest_facilities'] = [];
  const sorted = [...items].sort(
    (a, b) =>
      a.distance_from_start_m - b.distance_from_start_m ||
      a.facility_id.localeCompare(b.facility_id),
  );
  for (const f of sorted) {
    const dup = out.some(
      (o) =>
        o.facility_id === f.facility_id ||
        (o.type === f.type &&
          o.name === f.name &&
          Math.abs(o.distance_from_start_m - f.distance_from_start_m) <= 10),
    );
    if (!dup) out.push(f);
  }
  return out;
}

async function restFacilitiesAll(
  db: PlanContext['db'],
  lines: readonly { line: LngLat[]; distanceM: number }[],
): Promise<WalkRoute['rest_facilities'][]> {
  if (lines.length === 0) return [];
  const { rows } = await db.query<{
    r: number;
    public_id: string;
    type: FacilityType;
    name: string;
    verified_at: string;
    frac: number;
  }>(REST_SQL, [
    lines.map((x) => JSON.stringify({ type: 'LineString', coordinates: x.line })),
    REST_RADIUS_M,
    REST_TYPES,
  ]);
  return lines.map((x, r) =>
    dedupeRestFacilities(
      rows
        .filter((row) => row.r === r)
        .map((row) => ({
          facility_id: row.public_id,
          type: row.type,
          name: row.name,
          distance_from_start_m: Math.round(row.frac * x.distanceM),
          verified_at: row.verified_at,
        })),
    ),
  );
}

async function routeEnvironments(
  db: PlanContext['db'],
  routes: readonly PlannedRoute[],
  coords: readonly LngLat[][][],
  rankingApplied: boolean,
): Promise<WalkRoute['environment'][]> {
  if (routes.length === 0) return [];
  const { rows } = await db.query<{
    r: number;
    metric: string;
    p: number | null;
    v: number | null;
    d: string | null;
  }>(
    routes
      .map((_, r) => `select ${r}::int as r, e.* from (${envSql(2 * r + 1, 2 * r + 2)}) e`)
      .join('\nunion all\n'),
    routes.flatMap((route) => [
      route.segments.map((s) => s.edgeId),
      route.segments.map((s) => s.lengthM),
    ]),
  );
  const withEnv = new Set(rows.map((row) => row.r));
  if (withEnv.size === 0) return routes.map(() => null);
  const hot = await db.query<{ id: number }>(HOT_SQL, [
    [
      ...new Set(
        routes.flatMap((route, r) => (withEnv.has(r) ? route.segments.map((s) => s.edgeId) : [])),
      ),
    ],
    HOT_PERCENTILE,
  ]);
  const hotIds = new Set(hot.rows.map((row) => Number(row.id)));
  return routes.map((route, r) => {
    if (!withEnv.has(r)) return null;
    const by = new Map(rows.filter((row) => row.r === r).map((row) => [row.metric, row]));
    const p = (m: string) => {
      const v = by.get(m)?.p;
      return v === null || v === undefined ? null : Math.min(1, Math.max(0, Number(v)));
    };
    const pct = (m: string) => {
      const v = by.get(m)?.v;
      return v === null || v === undefined
        ? null
        : Math.round(Math.min(100, Math.max(0, Number(v))));
    };
    return {
      heat_percentile: p('LST_C'),
      green_percentile: p('NDVI'),
      lst_observed_date: by.get('LST_C')?.d ?? null,
      ndvi_observed_date: by.get('NDVI')?.d ?? null,
      note_key: 'env.reference_only' as const,
      ranking_applied: rankingApplied,
      shade_percent: pct('SHADE_PCT'),
      shade_percentile: p('SHADE_PCT'),
      canopy_percent: pct('CANOPY_PCT'),
      canopy_observed_date: by.get('CANOPY_PCT')?.d ?? null,
      hot_spans: hotSpans(route, coords[r] ?? [], hotIds),
    };
  });
}

export function hotSpans(
  route: Pick<PlannedRoute, 'segments'>,
  coords: readonly LngLat[][],
  hot: ReadonlySet<number>,
): NonNullable<WalkRoute['environment']>['hot_spans'] {
  const spans: { coords: LngLat[]; m: number }[] = [];
  let cur: { coords: LngLat[]; m: number } | null = null;
  route.segments.forEach((s, i) => {
    const c = coords[i];
    if (hot.has(s.edgeId) && c && c.length >= 2) {
      if (!cur) {
        cur = { coords: [...c], m: s.lengthM };
        spans.push(cur);
      } else {
        cur.coords.push(...c.slice(1));
        cur.m += s.lengthM;
      }
    } else cur = null;
  });
  return spans
    .filter((x) => x.m >= HOT_SPAN_MIN_M && x.coords.length >= 2)
    .sort((a, b) => b.m - a.m)
    .slice(0, HOT_SPAN_MAX)
    .map((x) => ({
      geometry: { type: 'LineString' as const, coordinates: x.coords },
      length_m: Math.round(x.m),
    }));
}

async function blockedSegments(
  ctx: PlanContext,
  reference: { type: 'LineString' | 'MultiLineString'; coordinates: unknown },
  constraints: readonly ConstraintKey[],
): Promise<WalkRouteResponse['blocked_segments']> {
  const { area, decisions } = ctx;
  if (!area || !decisions) return [];
  const reasons = new Map<number, NonNullable<ReturnType<typeof blockReason>>>();
  for (const id of area.edges.keys()) {
    if (!decisions.get(id).violation) continue;
    const r = blockReason(
      area.evidence.get(id) ?? [],
      constraints,
      ctx.plan.today,
      ctx.policy.eval,
    );
    if (r) reasons.set(id, r);
  }
  if (reasons.size === 0) return [];
  const { rows } = await ctx.db.query<{ id: number; gj: string }>(BLOCKED_SQL, [
    JSON.stringify(reference),
    [...reasons.keys()],
    BLOCKED_RADIUS_M,
    BLOCKED_SEGMENT_MAX,
  ]);
  return rows.map((row) => {
    const r = reasons.get(row.id)!;
    return {
      geometry: {
        type: 'LineString',
        coordinates: capCoords(coordsOf(row.gj), BLOCKED_SEGMENT_COORDS_MAX),
      },
      reason: r.reason,
      until: r.until,
      verified_at: r.verifiedAt,
    };
  });
}

function evidenceLatest(area: RoutingArea | null, today: string): string | null {
  if (!area) return null;
  let latest: string | null = null;
  for (const rows of area.evidence.values()) {
    for (const r of rows) {
      const d = dateOf(r);
      if (d <= today && (latest === null || d > latest)) latest = d;
    }
  }
  return latest;
}

export interface AssembledWalk {
  response: WalkRouteResponse;
  routeEdgeIds: number[][];
  violationEdgeIds: number[][];
  connectorFlags: boolean[];
  tooManyViolations: boolean;
}

export async function assembleWalkResponse(
  ctx: PlanContext,
  req: WalkRouteRequest,
  requestId: string,
): Promise<AssembledWalk> {
  const values = ctx.policy.values;
  if (!values) throw new Error('active policy values are required to assemble a route response');
  const { plan, area } = ctx;
  const today = plan.today;
  const envOn = values.flags.env_ranking_enabled;

  const tired = req.pace === 'TIRED';
  const speed = values.walking_speed_mps * (tired ? TIRED_SPEED_FACTOR : 1);
  const coordsAll = await segmentCoordsAll(ctx.db, plan.routes);
  const shapes = plan.routes.map((route, r) => {
    const coords = coordsAll[r] ?? [];
    const { head, tail, lengthM: connectM } = routeConnectors(plan.connect, req, coords);
    return {
      coords,
      head,
      tail,
      connectM,
      totalM: route.distanceM + connectM,
      line: joinCoords([...(head ? [head] : []), ...coords, ...(tail ? [tail] : [])]),
    };
  });
  const restAll = await restFacilitiesAll(
    ctx.db,
    shapes.map((x) => ({ line: x.line, distanceM: x.totalM })),
  );
  const envAll = await routeEnvironments(ctx.db, plan.routes, coordsAll, envOn);
  const extras: RouteExtras[] = [];
  for (const [r, route] of plan.routes.entries()) {
    const { coords, head, tail, connectM, totalM } = shapes[r]!;
    extras.push({
      route,
      coords,
      head,
      tail,
      totalM,
      rest: restAll[r] ?? [],
      environment: envAll[r] ?? null,
      durationS: estimateDurationS(totalM, route.crossingCount, speed),
      metrics: area ? routeMetrics(route, area, today, ctx.policy.eval) : null,
      paved: area ? pavedRatio(route, area, today, ctx.policy.eval) : 0,
      unverifiedM: route.segments
        .filter((s) => !(ctx.decisions?.isVerified(s.edgeId) ?? true))
        .reduce((n, s) => n + s.lengthM, 0),
      violationM: plan.conditionsRelaxed
        ? route.segments
            .filter((s) => (ctx.decisions?.conditionViolations(s.edgeId).length ?? 0) > 0)
            .reduce((n, s) => n + s.lengthM, 0)
        : 0,
      connectM,
    });
  }
  const levelWeight = ROUTE_LEVEL_UNVERIFIED_WEIGHT[plan.level];
  const rankDurationS = (x: RouteExtras) =>
    x.durationS +
    (x.unverifiedM * (levelWeight - 1)) / speed +
    (x.violationM * (RELAXED_VIOLATION_WEIGHT - 1)) / speed;

  const order = rankRoutes(
    extras.map((x, index) => ({
      index,
      durationS: rankDurationS(x),
      pavedRatio: x.paved,
      preferenceScore: preferenceScore({
        preferences: req.preferences,
        envRankingEnabled: envOn,
        restCount: x.rest.length,
        greenPercentile: x.environment?.green_percentile ?? null,
        heatPercentile: x.environment?.heat_percentile ?? null,
        shadePercentile: x.environment?.shade_percentile ?? null,
        restMaxGapM: maxRestGapM(
          x.rest.map((r) => r.distance_from_start_m),
          x.totalM,
        ),
        tactileRatio: x.metrics?.tactileRatio ?? 0,
        maxSlopePct: x.metrics ? x.metrics.maxSlopePct : null,
        slopeLimitPct: ctx.policy.eval.thresholds.steep_slope_violation_abs_pct,
        crossingCount: x.route.crossingCount,
        smoothRatio: x.metrics?.smoothRatio ?? 0,
      }),
    })),
    tired ? { detourCap: TIRED_DETOUR_CAP } : {},
  );

  const lead = req.voice_guidance ? values.lead_distances.voice : values.lead_distances.default;
  const violationEdgeIds: number[][] = [];
  const connectorFlags: boolean[] = [];
  let tooManyViolations = false;
  const routes: WalkRoute[] = order.map((i, rankIdx) => {
    const x = extras[i]!;
    const connector = (coords: LngLat[]): ManeuverSegment => ({
      coords,
      lengthM: lineM(coords[0]!, coords[1]!),
      isCrossing: false,
      isElevator: false,
    });
    const edgeSegs: ManeuverSegment[] = x.route.segments.map((s, k) => {
      const edge = area?.edges.get(s.edgeId);
      const nodeKind =
        s.startNode === ORIGIN_VERTEX ? undefined : area?.nodeKinds?.get(s.startNode);
      return {
        coords: x.coords[k]!,
        lengthM: s.lengthM,
        isCrossing: edge?.isCrossing ?? false,
        isElevator: edge?.highway === 'elevator' || nodeKind === 'ELEVATOR',
      };
    });
    const segs = [
      ...(x.head ? [connector(x.head)] : []),
      ...edgeSegs,
      ...(x.tail ? [connector(x.tail)] : []),
    ];
    const crossings = routeCrossingSpans(segs);
    const verifiedOf = (edgeId: number) => ctx.decisions?.isVerified(edgeId) ?? true;
    const violationsOf = (edgeId: number): readonly ConstraintKey[] =>
      plan.conditionsRelaxed ? (ctx.decisions?.conditionViolations(edgeId) ?? []) : [];
    const headM = x.head ? lineM(x.head[0]!, x.head[1]!) : 0;
    const tailM = x.tail ? lineM(x.tail[0]!, x.tail[1]!) : 0;
    const spans = unverifiedSpans([
      ...(x.head ? [{ coords: x.head, lengthM: headM, verified: false }] : []),
      ...x.route.segments.map((s, k) => ({
        coords: x.coords[k]!,
        lengthM: s.lengthM,
        verified: verifiedOf(s.edgeId),
        violation: violationsOf(s.edgeId).length > 0,
      })),
      ...(x.tail ? [{ coords: x.tail, lengthM: tailM, verified: false }] : []),
    ]);
    const violations = conditionViolationSpans([
      ...(x.head
        ? [{ coords: x.head, lengthM: headM, edgeId: null, constraints: [], sources: [] }]
        : []),
      ...x.route.segments.map((s, k) => {
        const cs = violationsOf(s.edgeId);
        return {
          coords: x.coords[k]!,
          lengthM: s.lengthM,
          edgeId: s.edgeId,
          constraints: cs,
          sources:
            cs.length > 0 && area
              ? violationSources(area.evidence.get(s.edgeId) ?? [], cs, today, ctx.policy.eval)
              : [],
        };
      }),
    ]);
    const cautions = area
      ? conditionViolationSpans([
          ...(x.head
            ? [{ coords: x.head, lengthM: headM, edgeId: null, constraints: [], sources: [] }]
            : []),
          ...x.route.segments.map((s, k) => {
            const evidence = area.evidence.get(s.edgeId) ?? [];
            const relaxed = violationsOf(s.edgeId);
            const sourcesByConstraint = new Map<ConstraintKey, EvidenceSourceType[]>();
            for (const constraint of Object.keys(CONSTRAINT_ATTRIBUTE) as ConstraintKey[]) {
              if (relaxed.includes(constraint)) continue;
              const rows = confirmedRows(
                evidence,
                CONSTRAINT_ATTRIBUTE[constraint],
                today,
                ctx.policy.eval,
              ).filter((row) => row.status === 'CONFIRMED_VIOLATION');
              if (!rows.length) continue;
              sourcesByConstraint.set(
                constraint,
                rows.map(({ row }) => row.sourceType),
              );
            }
            return {
              coords: x.coords[k]!,
              lengthM: s.lengthM,
              edgeId: s.edgeId,
              constraints: [...sourcesByConstraint.keys()],
              sources: (constraint: ConstraintKey) => sourcesByConstraint.get(constraint) ?? [],
            };
          }),
        ]).items.slice(0, CONDITION_VIOLATION_MAX)
      : [];
    const notVerifiedM = x.unverifiedM + x.connectM;
    const ratio =
      notVerifiedM <= 0 || x.totalM <= 0
        ? 1
        : Math.min(0.999, Math.round((1 - notVerifiedM / x.totalM) * 1000) / 1000);
    const connectors: RouteConnector[] = [
      ...(x.head
        ? [
            {
              end: 'ORIGIN' as const,
              length_m: Math.round(headM),
              geometry: {
                type: 'LineString' as const,
                coordinates: [x.head[0]!, x.head[1]!] as [LngLat, LngLat],
              },
            },
          ]
        : []),
      ...(x.tail
        ? [
            {
              end: 'DESTINATION' as const,
              length_m: Math.round(tailM),
              geometry: {
                type: 'LineString' as const,
                coordinates: [x.tail[0]!, x.tail[1]!] as [LngLat, LngLat],
              },
            },
          ]
        : []),
    ];
    violationEdgeIds[rankIdx] = violations.edgeIds;
    connectorFlags[rankIdx] = connectors.length > 0;
    if (violations.items.length > CONDITION_VIOLATION_MAX) tooManyViolations = true;
    const unknownGroups = (attr: EvidenceAttribute) =>
      new Set(
        x.route.edgeIds
          .filter((id) => ctx.decisions?.get(id).unknownAttributes.includes(attr) ?? false)
          .map((id) => area?.edges.get(id)?.groupKey ?? `e${id}`),
      ).size;
    return {
      route_id: `rt_${ulid(ctx.now.getTime())}`,
      rank: rankIdx + 1,
      status: x.route.status,
      distance_m: Math.round(x.totalM),
      duration_s: Math.round(x.durationS),
      geometry: { type: 'LineString', coordinates: joinCoords(segs.map((g) => g.coords)) },
      constraint_checks: plan.constraints.map((c) => {
        const n = unknownGroups(CONSTRAINT_ATTRIBUTE[c]);
        return {
          constraint: c,
          result: violations.items.some((v) => v.constraint === c)
            ? ('VIOLATED' as const)
            : n > 0
              ? ('PARTLY_UNKNOWN' as const)
              : ('CONFIRMED_OK' as const),
          unknown_edge_groups: n,
        };
      }),
      unknown_segments: [],
      verified_ratio: spans.length > 0 || violations.items.length > 0 ? ratio : 1,
      unverified_spans: spans,
      condition_violations: violations.items.slice(0, CONDITION_VIOLATION_MAX),
      ...(cautions.length ? { caution_spans: cautions } : {}),
      connectors,
      report_flags: [],
      segment_attributes: area ? segmentAttributes(x.route, area, today, ctx.policy.eval) : [],
      rest_facilities: x.rest,
      environment: x.environment,
      ...(crossings.length ? { crossing_spans: crossings } : {}),
      maneuvers: buildManeuvers(segs, lead),
    };
  });

  const reference =
    routes.length > 0
      ? { type: 'MultiLineString' as const, coordinates: routes.map((r) => r.geometry.coordinates) }
      : {
          type: 'LineString' as const,
          coordinates: [
            [req.origin.lng, req.origin.lat],
            [req.destination.lng, req.destination.lat],
          ],
        };

  const warnings: WalkRouteResponse['warnings'] = [];
  if ((req.origin.accuracy_m ?? 0) > 50) warnings.push('ORIGIN_ACCURACY_LOW');
  if (req.client_policy_version && req.client_policy_version !== ctx.policy.version)
    warnings.push('POLICY_UPDATED');

  const response: WalkRouteResponse = {
    request_id: requestId,
    policy_version: ctx.policy.version,
    generated_at: isoSeconds(ctx.now),
    requested_level: plan.requestedLevel,
    level: plan.level,
    fallback: plan.fallback,
    conditions_relaxed: plan.conditionsRelaxed && routes.length > 0,
    handoff: plan.handoff && routes.length === 0 ? 'KAKAOMAP' : null,
    routes,
    blocked_segments: await blockedSegments(ctx, reference, plan.constraints),
    no_route_reason: plan.noRouteReason,
    unverified_summary: plan.unverifiedSummary,
    data_freshness: {
      network_built_at: area?.networkBuiltAt ?? null,
      evidence_latest: evidenceLatest(area, today),
    },
    warnings,
    demo_network: order.some((i) =>
      extras[i]!.route.edgeIds.some((id) => area?.edges.get(id)?.isDemo === true),
    ),
  };
  return {
    response,
    routeEdgeIds: order.map((i) => extras[i]!.route.edgeIds),
    violationEdgeIds,
    connectorFlags,
    tooManyViolations,
  };
}

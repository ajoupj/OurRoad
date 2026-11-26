import type {
  ConditionViolation,
  ConstraintKey,
  EdgeGroupEvidenceResponse,
  NoRouteReason,
  PreferenceKey,
  UnverifiedSpan,
  WalkRoute,
  WalkRouteProfile,
  WalkRouteResponse,
} from '@modu/contracts';
import { t, tSpeech, type CopyKey, type Params } from '@modu/copy';
import { localFrame, projectOnSegment } from '@modu/nav-core';
import type { MapHazardKind, MapPress, MapRouteConditionKind, MapScene } from '@modu/ui/map';
import { distanceM } from '../map/geo.ts';
import { distanceParts } from '../search/places.ts';
import type { RouteProfileChoice } from '../settings/schema.ts';
import { levelName } from './level.ts';

export interface Phrase {
  screen: string;
  speech: string;
}

export const phrase = (key: CopyKey, params?: Params): Phrase => ({
  screen: t(key, params),
  speech: tSpeech(key, params),
});

const join = (parts: Phrase[], sep = ', '): Phrase => ({
  screen: parts.map((p) => p.screen).join(sep),
  speech: parts.map((p) => p.speech).join(sep),
});

export const durationPhrase = (s: number): Phrase =>
  phrase('route.duration', { min: Math.max(1, Math.ceil(s / 60)) });

export function distancePhrase(m: number): Phrase {
  const d = distanceParts(m)!;
  return phrase(d.key, d.params);
}

export const timeDistance = (r: WalkRoute): Phrase =>
  join([durationPhrase(r.duration_s), distancePhrase(r.distance_m)]);

export const candidateName = (route: WalkRoute): Phrase =>
  route.rank === 1
    ? phrase('route.candidate.recommended')
    : phrase('route.candidate.numbered', { n: route.rank - 1 });

const DEFAULT_PROFILE = ['DEFAULT'] as const;
const NO_PROFILES = [] as const;

export function routeProfiles(route: WalkRoute): readonly WalkRouteProfile[] {
  return route.profiles?.length ? route.profiles : route.rank === 1 ? DEFAULT_PROFILE : NO_PROFILES;
}

export function routeName(route: WalkRoute, selectedProfile?: RouteProfileChoice): Phrase {
  const profile = selectedProfile ?? routeProfiles(route)[0];
  return phrase(profile ? `route.profile.${profile}` : 'route.profile.other');
}

export function sameRouteProfiles(route: WalkRoute): Phrase | null {
  const profiles = routeProfiles(route).slice(1);
  if (!profiles.length) return null;
  const names = join(profiles.map((profile) => phrase(`route.profile.${profile}`)));
  const key = 'route.profile.same_route';
  return { screen: t(key, { names: names.screen }), speech: tSpeech(key, { names: names.speech }) };
}

export const isPartly = (r: WalkRoute): boolean => r.status === 'PARTLY_UNVERIFIED';

export const isRelaxed = (r: WalkRoute): boolean => r.status === 'CONDITIONS_NOT_MET';

export const needsNotice = (r: WalkRoute): boolean => isPartly(r) || isRelaxed(r);

function conditionSummary(spans: readonly ConditionViolation[]): Phrase | null {
  if (spans.length === 0) return null;
  const counts = new Map<ConstraintKey, number>();
  for (const v of spans) counts.set(v.constraint, (counts.get(v.constraint) ?? 0) + 1);
  return join(
    [...counts].map(([c, n]) => phrase('route.violation.count', { name: t(`cond.short.${c}`), n })),
  );
}

export const violationsPhrase = (r: WalkRoute): Phrase | null =>
  conditionSummary(r.condition_violations);

export function cautionsPhrase(r: WalkRoute): Phrase | null {
  const summary = conditionSummary(r.caution_spans ?? []);
  if (!summary) return null;
  return {
    screen: t('route.caution.list', { list: summary.screen }),
    speech: tSpeech('route.caution.list', { list: summary.speech }),
  };
}

export function routeCautionSpans(route: WalkRoute): ConditionViolation[] {
  return [...route.condition_violations, ...(route.caution_spans ?? [])].sort(
    (a, b) => a.start_m - b.start_m,
  );
}

export function fallbackPhrase(res: WalkRouteResponse): Phrase | null {
  if (res.routes.length === 0) return null;
  if (res.conditions_relaxed) return phrase('route.fallback.relaxed');
  if (res.fallback.some(({ reason }) => reason === 'PROFILE_UNAVAILABLE')) {
    return phrase(
      res.routes.every((route) => route.profiles?.includes('DEFAULT'))
        ? 'route.fallback.profile_base'
        : 'route.fallback.profile_alternatives',
    );
  }
  if (res.fallback.length === 0 || res.level === res.requested_level) return null;
  return phrase('route.fallback.lowered', {
    from: levelName(res.requested_level),
    to: levelName(res.level),
  });
}

export type ShareBucket = 'ALMOST_ALL' | 'MOST' | 'HALF' | 'SOME' | 'FEW';
export function shareBucket(ratio: number): ShareBucket {
  if (ratio >= 0.9) return 'ALMOST_ALL';
  if (ratio >= 0.6) return 'MOST';
  if (ratio >= 0.4) return 'HALF';
  if (ratio >= 0.1) return 'SOME';
  return 'FEW';
}
export const sharePhrase = (r: WalkRoute): Phrase =>
  phrase(`route.share.${shareBucket(r.verified_ratio)}`);

export function statusPhrase(r: WalkRoute): Phrase {
  if (isRelaxed(r)) {
    const p = phrase('route.status.not_met');
    const v = violationsPhrase(r);
    return v ? { screen: `${p.screen}: ${v.screen}`, speech: `${p.speech}, ${v.speech}` } : p;
  }
  if (isPartly(r)) {
    const p = phrase('route.status.partly');
    return { screen: p.screen, speech: `${p.speech}, ${sharePhrase(r).speech}` };
  }
  return phrase(r.status === 'CONDITIONS_MET' ? 'route.status.met' : 'route.status.not_evaluated');
}

export function unknownChecks(r: WalkRoute): Phrase | null {
  const names = r.constraint_checks
    .filter((c) => c.result === 'PARTLY_UNKNOWN')
    .map((c) => t(`cond.short.${c.constraint}`));
  return names.length ? phrase('route.check.partly_unknown', { names: names.join(', ') }) : null;
}

export const countText = (res: WalkRouteResponse): string =>
  t(res.routes.some(needsNotice) ? 'route.count_any' : 'route.count', { n: res.routes.length });

const ORDER: { key: ConstraintKey; item: (r: WalkRoute) => Phrase }[] = [
  { key: 'AVOID_STAIRS', item: stairsItem },
  { key: 'AVOID_STEEP_SLOPE', item: slopeItem },
  { key: 'AVOID_KERB', item: kerbItem },
  { key: 'AVOID_NARROW', item: widthItem },
];

function allValues(
  r: WalkRoute,
  pick: (s: WalkRoute['segment_attributes'][number]) => number | null,
) {
  if (r.segment_attributes.length === 0) return null;
  const values = r.segment_attributes.map(pick);
  return values.every((v): v is number => v !== null) ? values : null;
}

const fmt = (v: number) => String(Math.round(v * 10) / 10);

function hasCaution(route: WalkRoute, constraint: ConstraintKey): boolean {
  return (
    route.condition_violations.some((span) => span.constraint === constraint) ||
    route.caution_spans?.some((span) => span.constraint === constraint) === true
  );
}

function knownCaution(route: WalkRoute, constraint: ConstraintKey, unknown: CopyKey): Phrase {
  return hasCaution(route, constraint)
    ? phrase('route.info.caution_known', { name: t(`cond.short.${constraint}`) })
    : phrase(unknown);
}

function stairsItem(r: WalkRoute): Phrase {
  const s = r.segment_attributes.map((a) => a.stairs);
  if (s.includes('PRESENT') || hasCaution(r, 'AVOID_STAIRS'))
    return phrase('route.info.stairs_present');
  if (s.length && s.every((v) => v === 'NONE')) return phrase('route.info.stairs_none');
  return phrase('route.info.stairs_unknown');
}

function slopeItem(r: WalkRoute): Phrase {
  const v = allValues(r, (a) => a.max_abs_slope_pct);
  return v
    ? phrase('route.info.slope', { v: fmt(Math.max(...v)) })
    : knownCaution(r, 'AVOID_STEEP_SLOPE', 'route.info.slope_unknown');
}

function kerbItem(r: WalkRoute): Phrase {
  const v = allValues(r, (a) => a.max_kerb_cm);
  return v
    ? phrase('route.info.kerb', { v: fmt(Math.max(...v)) })
    : knownCaution(r, 'AVOID_KERB', 'route.info.kerb_unknown');
}

function widthItem(r: WalkRoute): Phrase {
  const v = allValues(r, (a) => a.min_width_m);
  return v
    ? phrase('route.info.width', { v: fmt(Math.min(...v)) })
    : knownCaution(r, 'AVOID_NARROW', 'route.info.width_unknown');
}

export function verifiedInfo(r: WalkRoute, constraints: readonly ConstraintKey[]): Phrase {
  const on = ORDER.filter((o) => constraints.includes(o.key));
  const off = ORDER.filter((o) => !constraints.includes(o.key));
  const mappedRestPlaces = r.mapped_rest_place_count ?? 0;
  return join([
    ...[...on, ...off].map((o) => o.item(r)),
    mappedRestPlaces > 0 && r.rest_facilities.length === 0
      ? phrase('route.profile.mapped_rest_places', { n: mappedRestPlaces })
      : phrase('route.info.rest', { n: r.rest_facilities.length }),
  ]);
}

export function speechDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일`;
}

export function fieldChecked(sourceTypes: readonly string[]): boolean {
  return sourceTypes.length > 0 && sourceTypes.every((s) => s === 'FIELD_SURVEY');
}

export function checkedRange(r: WalkRoute): Phrase | null {
  const dated = r.segment_attributes.filter(
    (a): a is typeof a & { verified_at: string } => a.verified_at !== null,
  );
  const dates = dated.map((a) => a.verified_at).sort();
  if (dates.length === 0) return null;
  const field = dated.every((a) => fieldChecked(a.source_types));
  const from = dates[0]!;
  const to = dates[dates.length - 1]!;
  if (from === to) {
    const k = field ? 'route.field_checked_day' : 'route.data_checked_day';
    return {
      screen: t(k, { date: from }),
      speech: tSpeech(k, { date: speechDate(from) }),
    };
  }
  const k = field ? 'route.field_checked_range' : 'route.data_checked_range';
  const toScreen = from.slice(0, 4) === to.slice(0, 4) ? to.slice(5) : to;
  return {
    screen: t(k, { from, to: toScreen }),
    speech: tSpeech(k, { from: speechDate(from), to: speechDate(to) }),
  };
}

export type EnvLevel = 'LOW' | 'MID' | 'HIGH';

export const envLevel = (p: number): EnvLevel => (p < 0.33 ? 'LOW' : p <= 0.66 ? 'MID' : 'HIGH');

export interface EnvChip {
  metric: 'heat' | 'green' | 'shade' | 'hot';
  value: Phrase;
  observed: Phrase | null;
  stale: boolean;
}

export function isStale(observed: string, today: string): boolean {
  const days =
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${observed}T00:00:00Z`)) / 86_400_000;
  return days > 365;
}

export function envChips(
  env: WalkRoute['environment'],
  preferences: readonly PreferenceKey[],
  today: string,
): { chips: EnvChip[]; label: Phrase } | null {
  const want: ('heat' | 'green')[] = [];
  if (preferences.includes('HEAT_REFERENCE')) want.push('heat');
  const greenCover = env?.green_cover_percent;
  const greenSource = env?.green_cover_source;
  if (
    preferences.includes('PREFER_GREEN') ||
    greenCover !== undefined ||
    (env?.green_percentile ?? null) !== null
  )
    want.push('green');
  const shadePct = env?.shade_percent ?? null;
  const hotN = env?.hot_spans?.length ?? 0;
  const wantShade = shadePct !== null || preferences.includes('PREFER_SHADE');
  if (want.length === 0 && !wantShade && hotN === 0) return null;
  const chips = want.map((metric): EnvChip => {
    if (metric === 'green' && greenCover !== undefined) {
      return {
        metric,
        value: phrase('env.chip.green_cover', { pct: greenCover }),
        observed: greenSource ? phrase(`env.chip.green_cover.${greenSource}`) : null,
        stale: false,
      };
    }
    const p = metric === 'heat' ? env?.heat_percentile : env?.green_percentile;
    const date = metric === 'heat' ? env?.lst_observed_date : env?.ndvi_observed_date;
    if (p === null || p === undefined || !date) {
      return {
        metric,
        value: phrase(metric === 'heat' ? 'env.chip.heat_none' : 'env.chip.green_none'),
        observed: null,
        stale: false,
      };
    }
    const level = t(`env.level.${envLevel(p)}`);
    return {
      metric,
      value: phrase(metric === 'heat' ? 'env.chip.heat' : 'env.chip.green', { level }),
      observed: {
        screen: t('env.chip.observed', { date }),
        speech: tSpeech('env.chip.observed', { date: speechDate(date) }),
      },
      stale: isStale(date, today),
    };
  });
  if (wantShade)
    chips.push({
      metric: 'shade',
      value:
        shadePct === null ? phrase('shade.chip_none') : phrase('shade.chip', { pct: shadePct }),
      observed: null,
      stale: false,
    });
  if (hotN > 0)
    chips.push({
      metric: 'hot',
      value: phrase('shade.hot', { n: hotN }),
      observed: null,
      stale: false,
    });
  const ranked = env?.ranking_applied === true;
  const label = ranked ? phrase('env.chip.ranked') : phrase('env.chip.reference_tag');
  return { chips, label };
}

export function envSpeech(e: { chips: EnvChip[]; label: Phrase }): string {
  return [
    ...e.chips.flatMap((c) => [
      c.value.speech,
      c.observed?.speech,
      c.stale ? t('env.chip.stale') : undefined,
    ]),
    e.label.speech,
  ]
    .filter(Boolean)
    .join(', ');
}

export function cardSpeech(
  r: WalkRoute,
  total: number,
  constraints: readonly ConstraintKey[],
  env?: string | null,
  profile?: RouteProfileChoice,
): string {
  const range = checkedRange(r);
  return [
    routeName(r, profile).speech,
    candidateName(r).speech,
    sameRouteProfiles(r)?.speech,
    statusPhrase(r).speech,
    timeDistance(r).speech,
    cautionsPhrase(r)?.speech,
    unknownChecks(r)?.speech,
    `${t('route.info.title')}, ${verifiedInfo(r, constraints).speech}`,
    range?.speech,
    env,
    r.report_flags.length ? t('route.report_nearby') : null,
    t('route.position', { n: total, i: r.rank }),
  ]
    .filter(Boolean)
    .join(', ');
}

export function summaryPhrase(res: WalkRouteResponse, profile?: RouteProfileChoice): Phrase | null {
  const route = res.routes[0];
  if (!route) return null;
  const head = countText(res);
  const name = join([routeName(route, profile), candidateName(route)]);
  const status = statusPhrase(route);
  const time = timeDistance(route);
  return {
    screen: `${head}. ${[name.screen, status.screen, time.screen].join(', ')}`,
    speech: `${head}. ${[name.speech, status.speech, time.speech].join(', ')}`,
  };
}

export const NO_ROUTE_REASON_KEY = {
  ONLY_UNVERIFIED: 'route.no_route.only_unverified',
  ALL_CANDIDATES_VIOLATE: 'route.no_route.all_violate',
  OUT_OF_SERVICE_AREA: 'route.no_route.out_of_area',
  NO_NETWORK: 'route.no_route.no_network',
  PROFILE_UNAVAILABLE: 'route.no_route.profile_unavailable',
} as const satisfies Record<NoRouteReason, CopyKey>;

export function conditionsMayHelp(reason: NoRouteReason): boolean {
  return reason === 'ONLY_UNVERIFIED' || reason === 'ALL_CANDIDATES_VIOLATE';
}

export function appliedConditions(constraints: readonly ConstraintKey[]): string {
  const [first, ...rest] = constraints;
  if (!first) return t('route.applied.none');
  const name = t(`cond.${first}`);
  return rest.length
    ? t('route.applied.many', { first: name, n: rest.length })
    : t('route.applied.one', { first: name });
}

interface Point {
  lat: number;
  lng: number;
}

const CONSTRAINT_HAZARD: Record<ConstraintKey, MapHazardKind> = {
  AVOID_STAIRS: 'STAIRS',
  AVOID_STEEP_SLOPE: 'STEEP_SLOPE',
  AVOID_KERB: 'KERB',
  AVOID_NARROW: 'NARROW',
};

export function routeCautionLines(route: WalkRoute, alongM = -1): MapScene['blocked'] {
  return routeCautionSpans(route).flatMap((span, i) =>
    span.end_m <= alongM
      ? []
      : [
          {
            id: `caution-${i}`,
            path: span.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })),
            label: t(`cond.short.${span.constraint}`),
            kind: CONSTRAINT_HAZARD[span.constraint],
            onRoute: true,
          },
        ],
  );
}

export function routeConditionSpans(
  route: WalkRoute | undefined,
): (UnverifiedSpan & { kind: MapRouteConditionKind })[] {
  return [
    ...(route?.environment_spans ?? []),
    ...(route?.crossing_spans ?? []).map((span) => ({ ...span, kind: 'CROSSING' as const })),
  ];
}

function routePointAt(path: readonly Point[], fraction: number): Point | undefined {
  if (path.length < 2) return path[0];
  const lengths = path.slice(1).map((end, index) => distanceM(path[index]!, end));
  let left = lengths.reduce((total, length) => total + length, 0) * fraction;
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index]!;
    if (length > 0 && left <= length) {
      const a = path[index]!;
      const b = path[index + 1]!;
      const portion = left / length;
      return { lat: a.lat + (b.lat - a.lat) * portion, lng: a.lng + (b.lng - a.lng) * portion };
    }
    left -= length;
  }
  return path.at(-1);
}

export function routeFeatureMarkers(
  route: WalkRoute | undefined,
  alongM = -1,
  reserved: readonly Point[] = [],
): MapScene['markers'] {
  const upcoming = route?.environment_spans?.filter((span) => span.end_m > alongM) ?? [];
  const environmentMarkers: MapScene['markers'] = (['GREEN', 'SHADE'] as const).flatMap((kind) => {
    const spans = upcoming.filter((span) => span.kind === kind);
    spans.sort((a, b) =>
      alongM < 0 ? b.end_m - b.start_m - (a.end_m - a.start_m) : a.start_m - b.start_m,
    );
    const span = spans[0];
    if (!span) return [];
    const path = span.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
    // Separate the symbols along a shared span so the green and shade measurements remain visible.
    const position = routePointAt(path, kind === 'GREEN' ? 0.35 : 0.65);
    return position
      ? [
          {
            id: `condition-${kind}-${span.start_m}`,
            kind: 'POINT' as const,
            position,
            label: t(`route.condition.${kind}`),
            routeFeature: kind,
          },
        ]
      : [];
  });
  const structureMarkers: MapScene['markers'] = [];
  const occupied = [...reserved, ...environmentMarkers.map(({ position }) => position)];
  route?.structure_spans?.forEach((span, index) => {
    if (span.end_m <= alongM) return;
    const path = span.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
    let position = routePointAt(path, 0.5);
    if (!position) return;
    const clearance = (point: Point) =>
      Math.min(...occupied.map((other) => distanceM(point, other)));
    let spacing = clearance(position);
    if (spacing < 30) {
      for (const fraction of [0.25, 0.75]) {
        const alternative = routePointAt(path, fraction);
        if (!alternative) continue;
        const candidateSpacing = clearance(alternative);
        if (candidateSpacing > spacing) {
          position = alternative;
          spacing = candidateSpacing;
        }
      }
    }
    structureMarkers.push({
      id: `structure-${span.kind}-${index}`,
      kind: 'POINT',
      position,
      label: t(`route.structure.${span.kind}`),
    });
    occupied.push(position);
  });
  return [...environmentMarkers, ...structureMarkers];
}

export function routeAtMapPress(routes: MapScene['routes'], press: MapPress): string | undefined {
  const { toXY } = localFrame(press);
  const tap = { x: 0, y: 0 };
  const radius = Math.min(100, press.metersPerPixel * 14);
  const nearest = routes
    .map((route) => {
      const path = route.path.map(toXY);
      let distance = Infinity;
      for (let index = 1; index < path.length; index += 1) {
        distance = Math.min(distance, projectOnSegment(tap, path[index - 1]!, path[index]!).d);
      }
      return { route, distance };
    })
    .sort((a, b) => a.distance - b.distance);
  const first = nearest[0];
  if (!first || first.distance > radius) return undefined;
  const selected = nearest.find(({ route }) => route.selected);
  if (selected && selected.distance <= first.distance + press.metersPerPixel * 2)
    return selected.route.id;
  return first.route.id;
}

const ROUTE_LABEL_FRACTIONS = [0.5, 0.35, 0.65, 0.25, 0.75, 0.15, 0.85];

function positionRouteLabels(routes: MapScene['routes']): void {
  const start = routes[0]?.path[0];
  if (!start) return;
  const { toXY } = localFrame(start);
  const paths = routes.map((route) => route.path.map(toXY));
  const anchors: ReturnType<typeof toXY>[] = [];
  routes.forEach((route, index) => {
    let bestScore = -Infinity;
    for (const fraction of ROUTE_LABEL_FRACTIONS) {
      const position = routePointAt(route.path, fraction);
      if (!position) continue;
      const point = toXY(position);
      let clearance = routes.length > 1 ? 60 : 0;
      for (const [otherIndex, path] of paths.entries()) {
        if (otherIndex === index) continue;
        for (let i = 1; i < path.length; i++) {
          clearance = Math.min(clearance, projectOnSegment(point, path[i - 1]!, path[i]!).d);
        }
      }
      const spacing = Math.min(
        120,
        ...anchors.map((p) => Math.hypot(p.x - point.x, p.y - point.y)),
      );
      const score = clearance + spacing;
      if (score > bestScore) {
        bestScore = score;
        route.labelAt = position;
      }
    }
    if (route.labelAt) anchors.push(toXY(route.labelAt));
  });
}

export function routeScene(
  res: WalkRouteResponse | null,
  selectedRank: number,
  origin: Point | null,
  destination: Point | null,
): MapScene {
  const markers: MapScene['markers'] = [];
  if (origin)
    markers.push({ id: 'start', kind: 'START', position: origin, label: t('trip.origin') });
  if (destination)
    markers.push({ id: 'end', kind: 'END', position: destination, label: t('trip.destination') });
  if (!res || res.routes.length === 0) return { routes: [], blocked: [], markers };
  const toPath = (c: [number, number][]) => c.map(([lng, lat]) => ({ lat, lng }));
  const picked = res.routes.find((r) => r.rank === selectedRank);
  const profile = picked && routeProfiles(picked)[0];
  const spans = picked?.unverified_spans ?? [];
  const hot = (picked?.environment?.hot_spans ?? []).map((h, i) => ({
    id: `hot-${i}`,
    path: toPath(h.geometry.coordinates),
  }));
  const routeConditions = routeConditionSpans(picked).map((span, i) => ({
    id: `route-condition-${i}`,
    kind: span.kind,
    path: toPath(span.geometry.coordinates),
  }));
  const unverified = spans.map((s, i) => ({
    id: `unverified-${i}`,
    path: toPath(s.geometry.coordinates),
    profile,
    candidateRank: picked?.rank,
  }));
  const routes: MapScene['routes'] = res.routes.map((route) => {
    const name =
      route.rank === 1
        ? t('route.candidate.recommended_short')
        : t('route.badge.alternative', { n: route.rank - 1 });
    const duration = t('route.bubble', { min: Math.max(1, Math.ceil(route.duration_s / 60)) });
    const selected = route.rank === selectedRank;
    return {
      id: route.route_id,
      path: toPath(route.geometry.coordinates),
      selected,
      label: selected ? `${name} · ${duration}` : name,
      profile: routeProfiles(route)[0],
      candidateRank: route.rank,
    };
  });
  positionRouteLabels(routes);
  const reserved = markers.map(({ position }) => position);
  for (const route of routes) {
    if (route.labelAt) reserved.push(route.labelAt);
  }
  markers.push(...routeFeatureMarkers(picked, -1, reserved));
  return {
    ...(unverified.length ? { unverified } : {}),
    ...(hot.length ? { hot } : {}),
    ...(routeConditions.length ? { routeConditions } : {}),
    routes,
    blocked: [
      ...(picked ? routeCautionLines(picked) : []),
      ...res.blocked_segments.map((b, i) => ({
        id: `blocked-${i}`,
        path: toPath(b.geometry.coordinates),
        label: t(`route.blocked.${b.reason}`),
        kind: b.reason,
        onRoute: false,
      })),
    ],
    markers,
  };
}

type EvidenceItem = EdgeGroupEvidenceResponse['attributes'][number];

export const SEGMENT_ATTRIBUTES = [
  'PASSABLE',
  'STAIRS',
  'SLOPE',
  'KERB',
  'WIDTH',
  'SURFACE',
  'TACTILE',
  'DISCONTINUITY',
  'CONSTRUCTION',
] as const;
const ALWAYS_SHOWN = new Set<string>([
  'PASSABLE',
  'STAIRS',
  'SLOPE',
  'KERB',
  'WIDTH',
  'SURFACE',
  'TACTILE',
]);

function valuePhrase(item: EvidenceItem): Phrase | null {
  const v = item.value;
  if (v === null) return null;
  if (typeof v === 'number') {
    const n = fmt(v);
    if (item.attribute === 'SLOPE') return phrase('segment.value.slope', { v: n });
    if (item.attribute === 'KERB') return phrase('segment.value.kerb', { v: n });
    if (item.attribute === 'WIDTH') return phrase('segment.value.width', { v: n });
    return { screen: n, speech: n };
  }
  const named: Record<string, CopyKey> = {
    NONE: 'segment.value.absent',
    PRESENT: 'segment.value.present',
    ABSENT: 'segment.value.absent',
    DAMAGED: 'segment.value.damaged',
    PAVED_SMOOTH: 'segment.value.PAVED_SMOOTH',
    PAVED_UNEVEN: 'segment.value.PAVED_UNEVEN',
    BLOCK_DAMAGED: 'segment.value.BLOCK_DAMAGED',
    GRAVEL: 'segment.value.GRAVEL',
    OTHER: 'segment.value.OTHER',
  };
  const key = named[v];
  return key ? phrase(key) : phrase('segment.value.OTHER');
}

function statusKey(item: EvidenceItem): CopyKey {
  if (item.status === 'CONFIRMED_OK') return 'segment.status.ok';
  if (item.status === 'CONFIRMED_VIOLATION') return 'segment.status.violation';
  return item.reason === 'EXPIRED' ? 'segment.status.expired' : 'segment.status.unknown';
}

export interface EvidenceRow {
  attribute: (typeof SEGMENT_ATTRIBUTES)[number];
  label: string;
  lines: Phrase[];
  speech: string;
}

export function evidenceRows(res: EdgeGroupEvidenceResponse): EvidenceRow[] {
  const items = res.attributes.filter((a) => a.source_type !== 'SATELLITE_DERIVED');
  const rows: EvidenceRow[] = [];
  for (const attribute of SEGMENT_ATTRIBUTES) {
    const mine = items
      .filter((a) => a.attribute === attribute)
      .sort((a, b) =>
        (b.verified_at ?? b.observed_at).localeCompare(a.verified_at ?? a.observed_at),
      );
    if (mine.length === 0 && !ALWAYS_SHOWN.has(attribute)) continue;
    const label = t(`segment.attr.${attribute}`);
    const lines: Phrase[] =
      mine.length === 0
        ? [phrase('segment.status.unknown')]
        : mine.map((item) => {
            const date = item.verified_at
              ? {
                  screen: t('segment.verified_on', { date: item.verified_at }),
                  speech: tSpeech('segment.verified_on', { date: speechDate(item.verified_at) }),
                }
              : {
                  screen: t('segment.observed_on', { date: item.observed_at }),
                  speech: tSpeech('segment.observed_on', { date: speechDate(item.observed_at) }),
                };
            const parts: Phrase[] = [];
            const value = valuePhrase(item);
            if (value) parts.push(value);
            parts.push(phrase(statusKey(item)), date);
            if (item.valid_until)
              parts.push({
                screen: t('segment.valid_until', { date: item.valid_until }),
                speech: tSpeech('segment.valid_until', { date: speechDate(item.valid_until) }),
              });
            parts.push(
              phrase(
                `source.${item.source_type as Exclude<typeof item.source_type, 'SATELLITE_DERIVED'>}`,
              ),
            );
            const screen = [
              value?.screen,
              item.status === 'CONFIRMED_OK' ? null : t(statusKey(item)),
              date.screen,
            ]
              .filter(Boolean)
              .join(', ');
            return { screen, speech: join(parts).speech };
          });
    rows.push({
      attribute,
      label,
      lines,
      speech: [label, ...lines.map((l) => l.speech)].join(', '),
    });
  }
  return rows;
}

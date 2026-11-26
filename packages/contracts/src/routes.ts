import { z } from 'zod';
import {
  ConstraintKey,
  EvidenceSourceType,
  FacilityType,
  NoRouteReason,
  PreferenceKey,
  ReportFlag,
  RouteLevel,
  RouteStatus,
} from './enums.ts';
import { PolicyVersionId } from './meta.ts';
import { Latitude, Longitude } from './places.ts';
import { RequestId } from './platform.ts';

export const WALK_ROUTE_PROFILES = ['DEFAULT', 'MOBILITY', 'SAFETY', 'COMFORT', 'REST'] as const;
export const WalkRouteProfile = z.enum(WALK_ROUTE_PROFILES);
export type WalkRouteProfile = z.infer<typeof WalkRouteProfile>;
export const ROUTE_MAX_ALTERNATIVES = WALK_ROUTE_PROFILES.length;
export const ROUTE_PROFILE_MAX_ALTERNATIVES = 4;

const WalkRouteProfiles = z
  .array(WalkRouteProfile)
  .min(1)
  .max(WALK_ROUTE_PROFILES.length)
  .refine((profiles) => new Set(profiles).size === profiles.length, {
    message: 'Walking route profiles must be unique',
  });

const RouteOrigin = z.strictObject({
  lat: Latitude,
  lng: Longitude,
  accuracy_m: z.number().min(0).max(500).optional().describe('위치 정확도(m). 50 초과면 경고'),
});

const RouteDestination = z.strictObject({
  lat: Latitude,
  lng: Longitude,
  place_id: z.string().max(100).optional().describe('장소 ID(로그·저장 금지)'),
});

export const WalkRouteRequest = z
  .strictObject({
    origin: RouteOrigin,
    destination: RouteDestination,
    constraints: z
      .array(ConstraintKey)
      .max(8)
      .describe('필수 통행 조건. 빈 배열이면 NOT_EVALUATED. 공사·단절·통행 불가는 항상 회피'),
    preferences: z.array(PreferenceKey).max(8).default([]),
    min_width_m: z
      .number()
      .min(0.5)
      .max(1.2)
      .optional()
      .describe(
        '내 휠체어 폭(m, 기기 설정). AVOID_NARROW와 함께일 때만 — 폭 기준 = max(정책 기준, 폭 + 0.3m), 더 엄격하게만',
      ),
    pace: z
      .enum(['NORMAL', 'TIRED'])
      .optional()
      .describe(
        'TIRED = 오늘 힘든 날: 예상 시간 걷는 속도 ×0.8, 선호로 1위가 될 수 있는 지연 상한 15%',
      ),
    level: RouteLevel.optional().describe(
      '길 찾기 기준 단계. 생략하면 단계 완화 없이 기존 응답을 반환. GENERAL·BASIC·INTERMEDIATE는 확인 안 된 구간을 표시와 함께 허용',
    ),
    voice_guidance: z.boolean().default(false),
    max_alternatives: z.number().int().min(1).max(ROUTE_MAX_ALTERNATIVES).default(4),
    client_policy_version: z.string().max(40).optional(),
  })
  .meta({ id: 'WalkRouteRequest' });
export type WalkRouteRequest = z.infer<typeof WalkRouteRequest>;
export type WalkRouteRequestInput = z.input<typeof WalkRouteRequest>;

export const ProfiledWalkRouteRequest = WalkRouteRequest.extend({
  profile: WalkRouteProfile.optional(),
  profiles: WalkRouteProfiles.optional(),
}).refine(({ profile, profiles }) => profile === undefined || profiles === undefined, {
  message: 'Choose an individual walking route profile or request one route per profile',
});
export type ProfiledWalkRouteRequest = z.infer<typeof ProfiledWalkRouteRequest>;
export type ProfiledWalkRouteRequestInput = z.input<typeof ProfiledWalkRouteRequest>;

export const ROUTE_PASSED_MAX = 200;
export const RoutePassedRequest = z
  .strictObject({
    edge_group_ids: z
      .array(z.string().regex(/^eg_[0-9A-HJKMNP-TV-Z]{26}$/))
      .min(1)
      .max(ROUTE_PASSED_MAX),
  })
  .meta({ id: 'RoutePassedRequest' });
export type RoutePassedRequest = z.infer<typeof RoutePassedRequest>;

export const UnverifiedAttribute = z.enum(['PASSABLE', 'STAIRS', 'SLOPE', 'KERB', 'WIDTH']);
export type UnverifiedAttribute = z.infer<typeof UnverifiedAttribute>;

export const UNVERIFIED_SAMPLE_MAX = 5;

export const UnverifiedSummary = z
  .strictObject({
    by_attribute: z.array(
      z.strictObject({
        attribute: UnverifiedAttribute,
        edge_group_count: z.number().int().positive(),
        sample_names: z.array(z.string()).max(UNVERIFIED_SAMPLE_MAX),
      }),
    ),
    total_edge_group_count: z.number().int().nonnegative(),
    expired_edge_group_count: z.number().int().nonnegative(),
  })
  .meta({ id: 'UnverifiedSummary' });
export type UnverifiedSummary = z.infer<typeof UnverifiedSummary>;

const IsoDate = z.iso.date();
const EdgeGroupPublicId = z.string().regex(/^eg_[0-9A-HJKMNP-TV-Z]{26}$/);

export const LngLat = z.tuple([Longitude, Latitude]);
export const GeoLineString = z
  .object({ type: z.literal('LineString'), coordinates: z.array(LngLat).min(2) })
  .meta({ id: 'GeoLineString' });

export const ConstraintCheck = z
  .strictObject({
    constraint: ConstraintKey,
    result: z.enum(['CONFIRMED_OK', 'PARTLY_UNKNOWN', 'VIOLATED']),
    unknown_edge_groups: z.number().int().nonnegative(),
  })
  .refine(
    (c) =>
      c.result === 'VIOLATED' || (c.result === 'CONFIRMED_OK') === (c.unknown_edge_groups === 0),
    { message: 'CONFIRMED_OK exactly when unknown_edge_groups is 0 (unless VIOLATED)' },
  );

export const UNVERIFIED_SPAN_MAX = 50;
export const UNVERIFIED_SPAN_COORDS_MAX = 500;

export const UnverifiedSpan = z.strictObject({
  start_m: z.number().int().nonnegative(),
  end_m: z.number().int().nonnegative(),
  geometry: z.object({
    type: z.literal('LineString'),
    coordinates: z.array(LngLat).min(2).max(UNVERIFIED_SPAN_COORDS_MAX),
  }),
});
export type UnverifiedSpan = z.infer<typeof UnverifiedSpan>;

export const ROUTE_CROSSING_SPAN_MAX = 100;
export const ROUTE_ENVIRONMENT_SPAN_MAX = 100;
export const WalkRouteEnvironmentKind = z.enum(['GREEN', 'SHADE']);
export type WalkRouteEnvironmentKind = z.infer<typeof WalkRouteEnvironmentKind>;
export const WalkRouteEnvironmentSpan = UnverifiedSpan.extend({ kind: WalkRouteEnvironmentKind });
export type WalkRouteEnvironmentSpan = z.infer<typeof WalkRouteEnvironmentSpan>;

export const ROUTE_STRUCTURE_SPAN_MAX = 100;
export const WalkRouteStructureKind = z.enum(['FOOTBRIDGE', 'ROAD_OVERPASS', 'PEDESTRIAN_TUNNEL']);
export type WalkRouteStructureKind = z.infer<typeof WalkRouteStructureKind>;
export const WalkRouteStructureSpan = UnverifiedSpan.extend({ kind: WalkRouteStructureKind });
export type WalkRouteStructureSpan = z.infer<typeof WalkRouteStructureSpan>;

export const CONDITION_VIOLATION_MAX = 50;

export const ConditionViolation = z.strictObject({
  constraint: ConstraintKey,
  start_m: z.number().int().nonnegative(),
  end_m: z.number().int().nonnegative(),
  source_types: z.array(EvidenceSourceType).min(1),
  geometry: z.object({
    type: z.literal('LineString'),
    coordinates: z.array(LngLat).min(2).max(UNVERIFIED_SPAN_COORDS_MAX),
  }),
});
export type ConditionViolation = z.infer<typeof ConditionViolation>;

export const RouteConnector = z.strictObject({
  end: z.enum(['ORIGIN', 'DESTINATION']),
  length_m: z.number().int().nonnegative(),
  geometry: z.object({
    type: z.literal('LineString'),
    coordinates: z.array(LngLat).length(2),
  }),
});
export type RouteConnector = z.infer<typeof RouteConnector>;

export const StairsPresence = z.enum(['NONE', 'PRESENT', 'UNKNOWN']);
export const TactilePaving = z.enum(['PRESENT', 'ABSENT', 'DAMAGED', 'UNKNOWN']);
export const CautionFlag = z.enum(['TACTILE_CHECK', 'SURFACE_ROUGH']);

export const SegmentAttributes = z.strictObject({
  edge_group_id: EdgeGroupPublicId.nullable(),
  name: z.string().nullable(),
  stairs: StairsPresence,
  max_abs_slope_pct: z.number().nonnegative().nullable(),
  max_kerb_cm: z.number().nonnegative().nullable(),
  min_width_m: z.number().nonnegative().nullable(),
  surface: z.string().nullable(),
  tactile_paving: TactilePaving,
  verified_at: IsoDate.nullable(),
  source_types: z.array(EvidenceSourceType),
  osm_hint: z.string().nullable(),
  caution_flags: z.array(CautionFlag),
});

export const RestFacility = z.strictObject({
  facility_id: z.string().regex(/^fc_[0-9A-HJKMNP-TV-Z]{26}$/),
  type: FacilityType,
  name: z.string(),
  distance_from_start_m: z.number().int().nonnegative(),
  verified_at: IsoDate,
});

export const HotSpan = z
  .strictObject({ geometry: GeoLineString, length_m: z.number().int().nonnegative() })
  .meta({ id: 'HotSpan' });

export const HOT_SPAN_MAX = 20;

export const RouteEnvironment = z.strictObject({
  heat_percentile: z.number().min(0).max(1).nullable(),
  green_percentile: z.number().min(0).max(1).nullable(),
  green_cover_percent: z.number().min(0).max(100).optional(),
  green_cover_source: z.enum(['LANDCOVER_MODEL', 'ESA_WORLDCOVER']).optional(),
  lst_observed_date: IsoDate.nullable(),
  ndvi_observed_date: IsoDate.nullable(),
  note_key: z.literal('env.reference_only'),
  ranking_applied: z.boolean(),
  shade_percent: z.number().min(0).max(100).nullable().default(null),
  shade_percentile: z.number().min(0).max(1).nullable().default(null),
  canopy_percent: z.number().min(0).max(100).nullable().default(null),
  canopy_observed_date: IsoDate.nullable().default(null),
  hot_spans: z.array(HotSpan).max(HOT_SPAN_MAX).default([]),
});

export const ManeuverType = z.enum([
  'DEPART',
  'STRAIGHT',
  'SLIGHT_LEFT',
  'LEFT',
  'SHARP_LEFT',
  'SLIGHT_RIGHT',
  'RIGHT',
  'SHARP_RIGHT',
  'CROSSING',
  'ELEVATOR',
  'ARRIVE',
]);
export type ManeuverType = z.infer<typeof ManeuverType>;

export const MANEUVER_INSTRUCTION_KEYS = {
  DEPART: 'nav.depart',
  STRAIGHT: 'nav.straight',
  SLIGHT_LEFT: 'nav.slight_left',
  LEFT: 'nav.turn_left',
  SHARP_LEFT: 'nav.sharp_left',
  SLIGHT_RIGHT: 'nav.slight_right',
  RIGHT: 'nav.turn_right',
  SHARP_RIGHT: 'nav.sharp_right',
  CROSSING: 'nav.crossing_ahead',
  ELEVATOR: 'nav.elevator',
  ARRIVE: 'nav.arrive_ahead',
} as const satisfies Record<ManeuverType, string>;

export const Maneuver = z.strictObject({
  seq: z.number().int().positive(),
  type: ManeuverType,
  at: z.strictObject({ lat: Latitude, lng: Longitude }),
  distance_from_prev_m: z.number().int().nonnegative(),
  bearing_deg: z.number().int().min(0).max(359),
  instruction_key: z.string().regex(/^nav\.[a-z_]+$/),
  params: z.strictObject({
    distance_m: z.number().int().nonnegative(),
    lead_m: z.array(z.number().int().positive()),
  }),
});

export const WalkRoute = z
  .strictObject({
    route_id: z.string().regex(/^rt_[0-9A-HJKMNP-TV-Z]{26}$/),
    rank: z.number().int().min(1).max(ROUTE_MAX_ALTERNATIVES),
    profiles: WalkRouteProfiles.optional().describe(
      '같은 경로가 선택된 목적. 첫 값은 지도와 목록에 사용하는 대표 목적',
    ),
    mapped_rest_place_count: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('경로 주변 지도에 등록된 쉼터 수. 접근성 현장 확인은 별도'),
    environment_spans: z
      .array(WalkRouteEnvironmentSpan)
      .max(ROUTE_ENVIRONMENT_SPAN_MAX)
      .optional()
      .describe('지도에서 구분해 표시하는 녹지와 그늘 추정 구간'),
    crossing_spans: z
      .array(UnverifiedSpan)
      .max(ROUTE_CROSSING_SPAN_MAX)
      .optional()
      .describe('지도 자료에 등록된 횡단보도를 지나는 구간'),
    structure_spans: z
      .array(WalkRouteStructureSpan)
      .max(ROUTE_STRUCTURE_SPAN_MAX)
      .optional()
      .describe('지도에 등록된 보행교, 육교, 지하 보행 통로를 지나는 구간'),
    status: RouteStatus,
    distance_m: z.number().int().nonnegative(),
    duration_s: z.number().int().nonnegative(),
    geometry: GeoLineString,
    constraint_checks: z.array(ConstraintCheck),
    unknown_segments: z.array(z.never()).max(0),
    verified_ratio: z.number().min(0).max(1),
    unverified_spans: z.array(UnverifiedSpan).max(UNVERIFIED_SPAN_MAX),
    condition_violations: z.array(ConditionViolation).max(CONDITION_VIOLATION_MAX),
    caution_spans: z
      .array(ConditionViolation)
      .max(CONDITION_VIOLATION_MAX)
      .optional()
      .describe('경로 안내에 표시할 자료 기반 주의 구간'),
    connectors: z.array(RouteConnector).max(2),
    report_flags: z.array(ReportFlag),
    segment_attributes: z.array(SegmentAttributes),
    rest_facilities: z.array(RestFacility),
    environment: RouteEnvironment.nullable(),
    maneuvers: z.array(Maneuver).min(2),
  })
  .refine(
    (r) => {
      const spans = r.unverified_spans.length > 0;
      const violations = r.condition_violations.length > 0;
      if (r.verified_ratio < 1 !== (spans || violations)) return false;
      if ((r.status === 'CONDITIONS_NOT_MET') !== violations) return false;
      if (r.status === 'PARTLY_UNVERIFIED') return spans;
      return r.status === 'CONDITIONS_NOT_MET' || !spans;
    },
    {
      message:
        'CONDITIONS_NOT_MET exactly when condition_violations is non-empty; PARTLY_UNVERIFIED exactly when unverified_spans is non-empty without violations; verified_ratio < 1 exactly when either is non-empty',
      path: ['status'],
    },
  )
  .refine((r) => r.connectors.length === 0 || r.status !== 'CONDITIONS_MET', {
    message: 'a route with a straight connector is never CONDITIONS_MET',
    path: ['connectors'],
  })
  .meta({ id: 'WalkRoute' });
export type WalkRoute = z.infer<typeof WalkRoute>;

export const BlockedReason = z.enum([
  'STAIRS',
  'STEEP_SLOPE',
  'KERB',
  'NARROW',
  'CONSTRUCTION',
  'DISCONTINUITY',
  'IMPASSABLE',
]);
export type BlockedReason = z.infer<typeof BlockedReason>;

export const BLOCKED_SEGMENT_MAX = 20;
export const BLOCKED_SEGMENT_COORDS_MAX = 50;

export const BlockedSegment = z.strictObject({
  geometry: z.object({
    type: z.literal('LineString'),
    coordinates: z.array(LngLat).min(2).max(BLOCKED_SEGMENT_COORDS_MAX),
  }),
  reason: BlockedReason,
  until: IsoDate.nullable(),
  verified_at: IsoDate,
});

export const RouteWarning = z.enum(['ORIGIN_ACCURACY_LOW', 'POLICY_UPDATED']);

export const WalkRouteResponse = z
  .strictObject({
    request_id: RequestId,
    policy_version: PolicyVersionId,
    generated_at: z.iso.datetime(),
    requested_level: RouteLevel,
    level: RouteLevel,
    fallback: z.array(z.strictObject({ level: RouteLevel, reason: NoRouteReason })).max(4),
    conditions_relaxed: z.boolean(),
    handoff: z.enum(['KAKAOMAP']).nullable(),
    routes: z.array(WalkRoute).max(ROUTE_MAX_ALTERNATIVES),
    blocked_segments: z.array(BlockedSegment).max(BLOCKED_SEGMENT_MAX),
    no_route_reason: NoRouteReason.nullable(),
    unverified_summary: UnverifiedSummary.nullable(),
    data_freshness: z.strictObject({
      network_built_at: IsoDate.nullable(),
      evidence_latest: IsoDate.nullable(),
    }),
    warnings: z.array(RouteWarning),
    demo_network: z.boolean(),
  })
  .refine((r) => (r.routes.length === 0) === (r.no_route_reason !== null), {
    message: 'no_route_reason is set exactly when routes is empty',
    path: ['no_route_reason'],
  })
  .refine((r) => (r.unverified_summary !== null) === (r.no_route_reason === 'ONLY_UNVERIFIED'), {
    message: 'unverified_summary only with ONLY_UNVERIFIED',
    path: ['unverified_summary'],
  })
  .refine((r) => r.routes.length > 0 || !r.demo_network, {
    message: 'demo_network only with routes',
    path: ['demo_network'],
  })
  .refine((r) => r.routes.every((route, i) => route.rank === i + 1), {
    message: 'routes are ordered by rank 1..n',
    path: ['routes'],
  })
  .refine((r) => r.handoff === null || r.routes.length === 0, {
    message: 'handoff only without routes',
    path: ['handoff'],
  })
  .refine((r) => r.conditions_relaxed || r.routes.every((x) => x.status !== 'CONDITIONS_NOT_MET'), {
    message: 'CONDITIONS_NOT_MET only when conditions_relaxed',
    path: ['conditions_relaxed'],
  })
  .refine((r) => r.fallback.length > 0 || r.level === r.requested_level, {
    message: 'level differs from requested_level only after fallback',
    path: ['level'],
  })
  .refine(
    (r) => r.level !== 'ADVANCED' || r.routes.every((x) => x.status !== 'PARTLY_UNVERIFIED'),
    {
      message: 'ADVANCED never returns PARTLY_UNVERIFIED',
      path: ['routes'],
    },
  )
  .meta({ id: 'WalkRouteResponse' });
export type WalkRouteResponse = z.infer<typeof WalkRouteResponse>;

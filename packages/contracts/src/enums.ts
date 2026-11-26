import { z } from 'zod';

export const TextScale = z.enum(['DEFAULT', 'LARGE', 'XLARGE']);
export const FacilityInterest = z.enum([
  'DISABILITY_FACILITY',
  'TOILET',
  'COOLING_SHELTER',
  'BUS_STOP',
]);
export const ConstraintKey = z.enum([
  'AVOID_STAIRS',
  'AVOID_STEEP_SLOPE',
  'AVOID_KERB',
  'AVOID_NARROW',
]);
export const PreferenceKey = z.enum([
  'HEAT_REFERENCE',
  'PREFER_GREEN',
  'PREFER_SHADE',
  'PREFER_REST',
  'PREFER_REST_SPACING',
  'PREFER_TACTILE',
  'PREFER_GENTLE',
  'PREFER_FEW_CROSSINGS',
  'PREFER_SMOOTH',
]);
export const EvidenceStatus = z.enum(['CONFIRMED_OK', 'CONFIRMED_VIOLATION', 'UNKNOWN']);
export const EvidenceSourceType = z.enum([
  'FIELD_SURVEY',
  'PUBLIC_DATA',
  'OSM',
  'VERIFIED_REPORT',
  'INSPECTION',
  'SATELLITE_DERIVED',
]);
export const RouteStatus = z.enum([
  'CONDITIONS_MET',
  'NOT_EVALUATED',
  'PARTLY_UNVERIFIED',
  'CONDITIONS_NOT_MET',
]);
export const RouteLevel = z.enum(['GENERAL', 'BASIC', 'INTERMEDIATE', 'ADVANCED']);
export const AiRole = z.enum([
  'report.photo_hint',
  'bus.route_region',
  'bus.route_text',
  'env.landcover',
]);
export const ReportFlag = z.enum(['UNVERIFIED_REPORT_NEARBY']);
export const NavState = z.enum([
  'IDLE',
  'GUIDING',
  'LOCATION_UNCERTAIN',
  'OFF_ROUTE',
  'REROUTING',
  'ARRIVED',
  'ENDED',
]);
export const BusWatchState = z.enum([
  'WAITING',
  'APPROACHING',
  'ARRIVING_NOW',
  'STALE',
  'SOURCE_ERROR',
  'BOARDED',
  'NEXT_IS_ALIGHT',
  'ALIGHT_NOW',
  'ENDED',
]);
export const ArrivalStatus = z.enum(['OK', 'STALE', 'SOURCE_ERROR', 'NO_SERVICE']);
export const ReportCategory = z.enum([
  'STAIRS_STEP',
  'STEEP_SLOPE',
  'KERB_GAP',
  'SIDEWALK_DAMAGE',
  'SIDEWALK_DISCONTINUITY',
  'CONSTRUCTION',
  'OBSTRUCTION',
  'TACTILE_PAVING',
  'RAMP_ELEVATOR_FAULT',
  'CROSSING_SIGNAL',
  'REST_FACILITY',
  'OTHER',
]);
export const ReportAiStatus = z.enum(['PENDING', 'CLASSIFIED', 'UNCERTAIN', 'FAILED']);
export const BlurStatus = z.enum(['PENDING', 'BLURRED', 'FAILED']);
export const ReportStatus = z.enum(['RECEIVED', 'IN_REVIEW', 'LINKED', 'REJECTED', 'DUPLICATE']);
export const IssueStatus = z.enum([
  'OPEN',
  'INSPECTION_PENDING',
  'CONFIRMED',
  'NOT_CONFIRMED',
  'ACTION_PLANNED',
  'ACTION_DONE',
  'RECHECK_PENDING',
  'RESOLVED',
  'REOPENED',
]);
export const VulnerabilityLevel = z.enum(['VERY_HIGH', 'HIGH', 'CAUTION', 'GOOD', 'NO_DATA']);
export const PriorityCategory = z.enum(['STAIRS_SLOPE', 'DAMAGE_DISCONTINUITY', 'HEAT_SHELTER']);
export const AdminRole = z.enum([
  'OPERATOR',
  'MUNI_ADMIN',
  'MUNI_OFFICER',
  'FIELD_SURVEYOR',
  'MUNI_VIEWER',
]);
export const EvidenceAttribute = z.enum([
  'STAIRS',
  'SLOPE',
  'KERB',
  'WIDTH',
  'DISCONTINUITY',
  'CONSTRUCTION',
  'PASSABLE',
  'SURFACE',
  'TACTILE',
]);
export const InspectionResult = z.enum(['DEFECT_CONFIRMED', 'NO_DEFECT', 'NEEDS_RECHECK']);
export const InspectionSeverity = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export const ActionType = z.enum([
  'REPAIR',
  'TEMP_SIGNAGE',
  'DETOUR_GUIDE',
  'FACILITY_INSTALL',
  'OTHER',
]);
export const RecheckResult = z.enum(['PASSED', 'FAILED']);
export const FacilityType = z.enum([
  'REST_AREA',
  'SHELTER',
  'TOILET_ACCESSIBLE',
  'TOILET_PUBLIC',
  'ELEVATOR',
  'RAMP',
  'ACCESSIBLE_ENTRANCE',
  'WHEELCHAIR_CHARGER',
  'OTHER',
]);
export const AccessStatus = z.enum(['VERIFIED', 'UNVERIFIED', 'BLOCKED']);
export const ReferenceAreaKind = z.enum([
  'ACCIDENT_ELDERLY',
  'ACCIDENT_CHILD',
  'ZONE_ELDERLY',
  'ZONE_DISABLED',
  'ZONE_CHILD',
]);
export const NoRouteReason = z.enum([
  'ONLY_UNVERIFIED',
  'ALL_CANDIDATES_VIOLATE',
  'OUT_OF_SERVICE_AREA',
  'NO_NETWORK',
  'PROFILE_UNAVAILABLE',
]);

export type TextScale = z.infer<typeof TextScale>;
export type FacilityInterest = z.infer<typeof FacilityInterest>;
export type ConstraintKey = z.infer<typeof ConstraintKey>;
export type PreferenceKey = z.infer<typeof PreferenceKey>;
export type EvidenceStatus = z.infer<typeof EvidenceStatus>;
export type EvidenceSourceType = z.infer<typeof EvidenceSourceType>;
export type RouteStatus = z.infer<typeof RouteStatus>;
export type RouteLevel = z.infer<typeof RouteLevel>;
export type AiRole = z.infer<typeof AiRole>;
export type ReportFlag = z.infer<typeof ReportFlag>;
export type NavState = z.infer<typeof NavState>;
export type BusWatchState = z.infer<typeof BusWatchState>;
export type ArrivalStatus = z.infer<typeof ArrivalStatus>;
export type ReportCategory = z.infer<typeof ReportCategory>;
export type ReportAiStatus = z.infer<typeof ReportAiStatus>;
export type BlurStatus = z.infer<typeof BlurStatus>;
export type ReportStatus = z.infer<typeof ReportStatus>;
export type IssueStatus = z.infer<typeof IssueStatus>;
export type VulnerabilityLevel = z.infer<typeof VulnerabilityLevel>;
export type PriorityCategory = z.infer<typeof PriorityCategory>;
export type AdminRole = z.infer<typeof AdminRole>;
export type EvidenceAttribute = z.infer<typeof EvidenceAttribute>;
export type InspectionResult = z.infer<typeof InspectionResult>;
export type InspectionSeverity = z.infer<typeof InspectionSeverity>;
export type ActionType = z.infer<typeof ActionType>;
export type RecheckResult = z.infer<typeof RecheckResult>;
export type FacilityType = z.infer<typeof FacilityType>;
export type AccessStatus = z.infer<typeof AccessStatus>;
export type ReferenceAreaKind = z.infer<typeof ReferenceAreaKind>;
export type NoRouteReason = z.infer<typeof NoRouteReason>;

export const REGISTRY_ENUMS = {
  text_scale: TextScale.options,
  facility_interest: FacilityInterest.options,
  constraint_key: ConstraintKey.options,
  preference_key: PreferenceKey.options,
  evidence_status: EvidenceStatus.options,
  evidence_source_type: EvidenceSourceType.options,
  route_status: RouteStatus.options,
  route_level: RouteLevel.options,
  ai_role: AiRole.options,
  report_flag: ReportFlag.options,
  nav_state: NavState.options,
  bus_watch_state: BusWatchState.options,
  arrival_status: ArrivalStatus.options,
  report_category: ReportCategory.options,
  report_ai_status: ReportAiStatus.options,
  blur_status: BlurStatus.options,
  report_status: ReportStatus.options,
  issue_status: IssueStatus.options,
  vulnerability_level: VulnerabilityLevel.options,
  priority_category: PriorityCategory.options,
  admin_role: AdminRole.options,
  evidence_attribute: EvidenceAttribute.options,
  inspection_result: InspectionResult.options,
  inspection_severity: ['1', '2', '3'],
  action_type: ActionType.options,
  recheck_result: RecheckResult.options,
  facility_type: FacilityType.options,
  reference_area_kind: ReferenceAreaKind.options,
  access_status: AccessStatus.options,
  no_route_reason: NoRouteReason.options,
} as const satisfies Record<string, readonly string[]>;

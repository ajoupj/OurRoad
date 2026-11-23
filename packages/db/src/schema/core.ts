import { DevicePlatform } from '@modu/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  DB_ONLY_VALUES as L,
  REGISTRY_VALUES as R,
  SATELLITE_FORBIDDEN_ATTRIBUTES,
} from '../enums.ts';
import {
  bytea,
  citext,
  ck,
  createdAt,
  geometry,
  id,
  isDemo,
  oneOf,
  publicIdCheck,
  ref,
  rowVersion,
  updatedAt,
} from './columns.ts';

export const core = pgSchema('core');

const Point = geometry('Point');
const LineString = geometry('LineString');
const MultiLineString = geometry('MultiLineString');
const MultiPolygon = geometry('MultiPolygon');

export const region = core.table(
  'region',
  {
    id: id(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    boundary: MultiPolygon('boundary'),
    serviceBufferM: integer('service_buffer_m').notNull().default(2000),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('region_code_uq').on(t.code),
    ck('region_code_ck', `"code" ~ '^[a-z][a-z0-9-]{1,30}$'`),
    ck('region_service_buffer_m_ck', `"service_buffer_m" > 0`),
    index('region_boundary_gix').using('gist', t.boundary),
  ],
);

export const organization = core.table(
  'organization',
  {
    id: id(),
    regionId: ref('region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('organization_region_name_uq').on(t.regionId, t.name),
    oneOf('organization_kind_ck', 'kind', L.organization_kind),
  ],
);

export const adminUser = core.table(
  'admin_user',
  {
    id: id(),
    publicId: text('public_id').notNull(),
    organizationId: ref('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'restrict' }),
    email: citext('email').notNull(),
    name: text('name').notNull(),
    role: text('role').notNull(),
    passwordHash: text('password_hash').notNull(),
    totpSecretEnc: bytea('totp_secret_enc'),
    isActive: boolean('is_active').notNull().default(true),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    rowVersion: rowVersion(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('admin_user_public_id_uq').on(t.publicId),
    unique('admin_user_email_uq').on(t.email),
    publicIdCheck('admin_user', '[a-z]{2}'),
    oneOf('admin_user_role_ck', 'role', R.admin_role),
    ck('admin_user_failed_logins_ck', `"failed_logins" >= 0`),
  ],
);

export const adminSession = core.table(
  'admin_session',
  {
    id: id(),
    userId: ref('user_id')
      .notNull()
      .references(() => adminUser.id, { onDelete: 'cascade' }),
    tokenHash: bytea('token_hash').notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    idleExpiresAt: timestamp('idle_expires_at', { withTimezone: true }).notNull(),
    ipHash: bytea('ip_hash'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    unique('admin_session_token_hash_uq').on(t.tokenHash),
    index('admin_session_user_id_ix').on(t.userId),
    index('admin_session_expires_at_ix').on(t.expiresAt),
  ],
);

export const adminInvite = core.table(
  'admin_invite',
  {
    id: id(),
    userId: ref('user_id')
      .notNull()
      .references(() => adminUser.id, { onDelete: 'cascade' }),
    tokenHash: bytea('token_hash').notNull(),
    totpSecretEnc: bytea('totp_secret_enc'),
    createdBy: ref('created_by').references(() => adminUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [
    unique('admin_invite_token_hash_uq').on(t.tokenHash),
    index('admin_invite_user_id_ix').on(t.userId),
  ],
);

export const device = core.table(
  'device',
  {
    id: id(),
    tokenHash: bytea('token_hash').notNull(),
    platform: text('platform').notNull(),
    appVersion: text('app_version').notNull(),
    abuseScore: integer('abuse_score').notNull().default(0),
    blockedAt: timestamp('blocked_at', { withTimezone: true }),
    createdAt: createdAt(),
    lastSeenDate: date('last_seen_date')
      .notNull()
      .default(sql`CURRENT_DATE`),
  },
  (t) => [
    unique('device_token_hash_uq').on(t.tokenHash),
    oneOf('device_platform_ck', 'platform', DevicePlatform.options),
  ],
);

export const pedNode = core.table(
  'ped_node',
  {
    id: id(),
    regionId: ref('region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    geom: Point('geom').notNull(),
    nodeKind: text('node_kind').notNull().default('PLAIN'),
    osmNodeId: bigint('osm_node_id', { mode: 'number' }),
    crossingSignal: text('crossing_signal'),
    hasAudioSignal: boolean('has_audio_signal'),
    tactilePaving: boolean('tactile_paving'),
    raisedCrossing: boolean('raised_crossing'),
    trafficIsland: boolean('traffic_island'),
    remainingTimeDisplay: boolean('remaining_time_display'),
    pushButtonSignal: boolean('push_button_signal'),
    crossingSource: text('crossing_source'),
    crossingDataDate: date('crossing_data_date'),
    signalSource: text('signal_source'),
    signalDataDate: date('signal_data_date'),
    isDemo: isDemo(),
    createdAt: createdAt(),
  },
  (t) => [
    oneOf('ped_node_node_kind_ck', 'node_kind', L.node_kind),
    index('ped_node_geom_gix').using('gist', t.geom),
    index('ped_node_osm_node_id_ix').on(t.osmNodeId),
    index('ped_node_region_id_ix').on(t.regionId),
    index('ped_node_special_ix')
      .on(t.id)
      .where(sql`${t.nodeKind} <> 'PLAIN'`),
  ],
);

export const edgeGroup = core.table(
  'edge_group',
  {
    id: id(),
    publicId: text('public_id').notNull(),
    regionId: ref('region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    name: text('name'),
    geom: MultiLineString('geom').notNull(),
    lengthM: doublePrecision('length_m').notNull(),
    isDemo: isDemo(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('edge_group_public_id_uq').on(t.publicId),
    publicIdCheck('edge_group', 'eg'),
    ck('edge_group_length_m_ck', `"length_m" >= 0`),
    index('edge_group_geom_gix').using('gist', t.geom),
    index('edge_group_region_id_ix').on(t.regionId),
  ],
);

export const pedEdge = core.table(
  'ped_edge',
  {
    id: id(),
    regionId: ref('region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    source: ref('source')
      .notNull()
      .references(() => pedNode.id, { onDelete: 'restrict' }),
    target: ref('target')
      .notNull()
      .references(() => pedNode.id, { onDelete: 'restrict' }),
    edgeGroupId: ref('edge_group_id').references(() => edgeGroup.id, { onDelete: 'set null' }),
    geom: LineString('geom').notNull(),
    lengthM: doublePrecision('length_m').notNull(),
    cost: doublePrecision('cost').notNull(),
    reverseCost: doublePrecision('reverse_cost').notNull(),
    highway: text('highway').notNull(),
    isSteps: boolean('is_steps').notNull().default(false),
    isCrossing: boolean('is_crossing').notNull().default(false),
    osmWayId: bigint('osm_way_id', { mode: 'number' }),
    networkVersion: text('network_version').notNull(),
    isDemo: isDemo(),
    createdAt: createdAt(),
  },
  (t) => [
    ck('ped_edge_length_m_ck', `"length_m" > 0`),
    ck('ped_edge_cost_ck', `"cost" > 0 OR "cost" = -1`),
    ck('ped_edge_reverse_cost_ck', `"reverse_cost" > 0 OR "reverse_cost" = -1`),
    index('ped_edge_geom_gix').using('gist', t.geom),
    index('ped_edge_source_ix').on(t.source),
    index('ped_edge_target_ix').on(t.target),
    index('ped_edge_edge_group_id_ix').on(t.edgeGroupId),
    index('ped_edge_region_network_ix').on(t.regionId, t.networkVersion),
  ],
);

export const edgeAttributeEvidence = core.table(
  'edge_attribute_evidence',
  {
    id: id(),
    edgeId: ref('edge_id')
      .notNull()
      .references(() => pedEdge.id, { onDelete: 'cascade' }),
    attribute: text('attribute').notNull(),
    valueNum: doublePrecision('value_num'),
    valueText: text('value_text'),
    status: text('status').notNull(),
    sourceType: text('source_type').notNull(),
    sourceRef: text('source_ref').notNull(),
    observedAt: date('observed_at').notNull(),
    verifiedAt: date('verified_at'),
    validUntil: date('valid_until'),
    confidence: text('confidence').notNull(),
    supersededBy: ref('superseded_by'),
    policyVersion: text('policy_version'),
    isDemo: isDemo(),
    createdAt: createdAt(),
  },
  (t) => [
    oneOf('edge_attribute_evidence_attribute_ck', 'attribute', R.evidence_attribute),
    oneOf('edge_attribute_evidence_status_ck', 'status', R.evidence_status),
    oneOf('edge_attribute_evidence_source_type_ck', 'source_type', R.evidence_source_type),
    oneOf('edge_attribute_evidence_confidence_ck', 'confidence', L.evidence_confidence),
    ck(
      'edge_attribute_evidence_satellite_ck',
      `NOT ("source_type" = 'SATELLITE_DERIVED' AND "attribute" IN (${SATELLITE_FORBIDDEN_ATTRIBUTES.map((a) => `'${a}'`).join(', ')}))`,
    ),
    ck(
      'edge_attribute_evidence_osm_ck',
      `NOT ("source_type" = 'OSM' AND "status" = 'CONFIRMED_OK')`,
    ),
    foreignKey({
      name: 'edge_attribute_evidence_superseded_by_fk',
      columns: [t.supersededBy],
      foreignColumns: [t.id],
    }),
    ck(
      'edge_attribute_evidence_superseded_ck',
      `"superseded_by" IS NULL OR "superseded_by" <> "id"`,
    ),
    index('edge_attribute_evidence_edge_attr_ix').on(t.edgeId, t.attribute),
    index('edge_attribute_evidence_valid_until_ix').on(t.validUntil),
  ],
);

export const facility = core.table(
  'facility',
  {
    id: id(),
    publicId: text('public_id').notNull(),
    regionId: ref('region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    type: text('type').notNull(),
    name: text('name').notNull(),
    geom: Point('geom').notNull(),
    entranceGeom: Point('entrance_geom'),
    accessibility: jsonb('accessibility').notNull().default({}),
    sourceType: text('source_type').notNull(),
    sourceRef: text('source_ref'),
    observedAt: date('observed_at').notNull(),
    verifiedAt: date('verified_at'),
    status: text('status').notNull().default('UNKNOWN'),
    isDemo: isDemo(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('facility_public_id_uq').on(t.publicId),
    publicIdCheck('facility', 'fc'),
    oneOf('facility_type_ck', 'type', R.facility_type),
    oneOf('facility_source_type_ck', 'source_type', R.evidence_source_type),
    oneOf('facility_status_ck', 'status', L.facility_status),
    index('facility_geom_gix').using('gist', t.geom),
    index('facility_entrance_geom_gix').using('gist', t.entranceGeom),
    index('facility_region_type_ix').on(t.regionId, t.type),
  ],
);

export const busStation = core.table(
  'bus_station',
  {
    stationId: text('station_id').primaryKey(),
    regionId: ref('region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    mobileNo: text('mobile_no'),
    geom: Point('geom').notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('bus_station_geom_gix').using('gist', t.geom),
    index('bus_station_region_id_ix').on(t.regionId),
  ],
);

export const busRoute = core.table(
  'bus_route',
  {
    routeId: text('route_id').primaryKey(),
    routeNo: text('route_no').notNull(),
    routeType: text('route_type').notNull(),
    startStationId: text('start_station_id'),
    endStationId: text('end_station_id'),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('bus_route_route_no_ix').on(t.routeNo)],
);

export const busRouteStation = core.table(
  'bus_route_station',
  {
    routeId: text('route_id')
      .notNull()
      .references(() => busRoute.routeId, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    stationId: text('station_id')
      .notNull()
      .references(() => busStation.stationId, { onDelete: 'restrict' }),
    turnPoint: boolean('turn_point').notNull().default(false),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'bus_route_station_pk', columns: [t.routeId, t.seq] }),
    ck('bus_route_station_seq_ck', `"seq" >= 1`),
    index('bus_route_station_station_id_ix').on(t.stationId),
  ],
);

export const stationGuide = core.table(
  'station_guide',
  {
    id: id(),
    publicId: text('public_id').notNull(),
    regionId: ref('region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    stationKey: text('station_key').notNull(),
    name: text('name').notNull(),
    lines: jsonb('lines').notNull().default([]),
    geom: Point('geom').notNull(),
    elevators: jsonb('elevators').notNull().default([]),
    transfers: jsonb('transfers').notNull().default([]),
    observedAt: date('observed_at').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('station_guide_public_id_uq').on(t.publicId),
    publicIdCheck('station_guide', 'st'),
    unique('station_guide_region_key_uq').on(t.regionId, t.stationKey),
    index('station_guide_geom_gix').using('gist', t.geom),
  ],
);

export const referenceArea = core.table(
  'reference_area',
  {
    id: id(),
    regionId: ref('region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    sourceRef: text('source_ref').notNull(),
    name: text('name').notNull(),
    geom: MultiPolygon('geom').notNull(),
    stats: jsonb('stats').notNull().default({}),
    observedAt: date('observed_at').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('reference_area_region_ref_uq').on(t.regionId, t.sourceRef),
    oneOf('reference_area_kind_ck', 'kind', R.reference_area_kind),
    index('reference_area_geom_gix').using('gist', t.geom),
  ],
);

export const busRouteShape = core.table(
  'bus_route_shape',
  {
    routeId: text('route_id')
      .primaryKey()
      .references(() => busRoute.routeId, { onDelete: 'cascade' }),
    geom: LineString('geom').notNull(),
    pointCount: integer('point_count').notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('bus_route_shape_geom_gix').using('gist', t.geom),
    ck('bus_route_shape_points_ck', `"point_count" >= 2`),
  ],
);

export const satelliteScene = core.table(
  'satellite_scene',
  {
    id: id(),
    collection: text('collection').notNull(),
    sceneId: text('scene_id').notNull(),
    acquiredAt: timestamp('acquired_at', { withTimezone: true }).notNull(),
    cloudCover: real('cloud_cover'),
    aoiRegionId: ref('aoi_region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    license: text('license').notNull(),
    processingVersion: text('processing_version').notNull(),
    stacHref: text('stac_href').notNull(),
    tilePrefix: text('tile_prefix'),
    tilesActive: boolean('tiles_active').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('satellite_scene_collection_scene_version_uq').on(
      t.collection,
      t.sceneId,
      t.processingVersion,
    ),
    oneOf('satellite_scene_collection_ck', 'collection', L.satellite_collection),
    ck(
      'satellite_scene_cloud_cover_ck',
      `"cloud_cover" IS NULL OR ("cloud_cover" >= 0 AND "cloud_cover" <= 100)`,
    ),
  ],
);

export const edgeEnvMetric = core.table(
  'edge_env_metric',
  {
    edgeId: ref('edge_id')
      .notNull()
      .references(() => pedEdge.id, { onDelete: 'cascade' }),
    metric: text('metric').notNull(),
    value: real('value').notNull(),
    percentile: real('percentile'),
    sceneIds: text('scene_ids')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    observedDateFrom: date('observed_date_from'),
    observedDateTo: date('observed_date_to'),
    methodVersion: text('method_version').notNull(),
    isDemo: isDemo(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'edge_env_metric_pk', columns: [t.edgeId, t.metric, t.methodVersion] }),
    oneOf('edge_env_metric_metric_ck', 'metric', L.env_metric),
    ck(
      'edge_env_metric_percentile_ck',
      `"percentile" IS NULL OR ("percentile" >= 0 AND "percentile" <= 1)`,
    ),
    index('edge_env_metric_metric_ix').on(t.metric),
  ],
);

export const fieldSurveyRecord = core.table(
  'field_survey_record',
  {
    id: id(),
    regionId: ref('region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    importId: text('import_id').notNull(),
    recordId: text('record_id').notNull(),
    surveyorCode: text('surveyor_code').notNull(),
    surveyedAt: timestamp('surveyed_at', { withTimezone: true }).notNull(),
    geom: Point('geom').notNull(),
    endGeom: Point('end_geom'),
    matchedEdgeId: ref('matched_edge_id').references(() => pedEdge.id, { onDelete: 'set null' }),
    matchDistanceM: real('match_distance_m'),
    passable: boolean('passable'),
    stairsPresent: boolean('stairs_present'),
    stepCount: integer('step_count'),
    kerbHeightCm: real('kerb_height_cm'),
    slopePct: real('slope_pct'),
    effectiveWidthM: real('effective_width_m'),
    tactilePaving: text('tactile_paving'),
    surface: text('surface'),
    stopFacility: jsonb('stop_facility'),
    pointKind: text('point_kind'),
    crossSlopePct: real('cross_slope_pct'),
    discontinuity: boolean('discontinuity'),
    constructionUntil: date('construction_until'),
    rowSha: text('row_sha'),
    photoKeys: text('photo_keys')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    note: text('note'),
    validationErrors: jsonb('validation_errors'),
    isDemo: isDemo(),
    createdAt: createdAt(),
  },
  (t) => [
    ck('field_survey_record_slope_pct_ck', `"slope_pct" IS NULL OR "slope_pct" BETWEEN -30 AND 30`),
    ck(
      'field_survey_record_kerb_height_cm_ck',
      `"kerb_height_cm" IS NULL OR "kerb_height_cm" BETWEEN 0 AND 50`,
    ),
    ck(
      'field_survey_record_effective_width_m_ck',
      `"effective_width_m" IS NULL OR "effective_width_m" BETWEEN 0 AND 10`,
    ),
    ck('field_survey_record_step_count_ck', `"step_count" IS NULL OR "step_count" >= 0`),
    oneOf('field_survey_record_tactile_paving_ck', 'tactile_paving', L.tactile_paving, {
      nullable: true,
    }),
    index('field_survey_record_geom_gix').using('gist', t.geom),
    index('field_survey_record_end_geom_gix').using('gist', t.endGeom),
    index('field_survey_record_import_ix').on(t.importId),
    oneOf(
      'field_survey_record_point_kind_ck',
      'point_kind',
      ['SEGMENT', 'CROSSING', 'KERB', 'STAIRS', 'BUS_STOP'],
      { nullable: true },
    ),
    ck(
      'field_survey_record_cross_slope_pct_ck',
      `"cross_slope_pct" IS NULL OR "cross_slope_pct" BETWEEN -15 AND 15`,
    ),
    index('field_survey_record_region_record_ix').on(t.regionId, t.recordId),
  ],
);

export const segmentIssue = core.table(
  'segment_issue',
  {
    id: id(),
    publicId: text('public_id').notNull(),
    regionId: ref('region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    edgeGroupId: ref('edge_group_id')
      .notNull()
      .references(() => edgeGroup.id, { onDelete: 'restrict' }),
    category: text('category').notNull(),
    status: text('status').notNull().default('OPEN'),
    reportCount: integer('report_count').notNull().default(0),
    verified: boolean('verified').notNull().default(false),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    rowVersion: rowVersion(),
    isDemo: isDemo(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('segment_issue_public_id_uq').on(t.publicId),
    publicIdCheck('segment_issue', 'is'),
    oneOf('segment_issue_category_ck', 'category', R.report_category),
    oneOf('segment_issue_status_ck', 'status', R.issue_status),
    ck('segment_issue_report_count_ck', `"report_count" >= 0`),
    uniqueIndex('segment_issue_open_uq')
      .on(t.edgeGroupId, t.category)
      .where(sql`status NOT IN ('RESOLVED', 'NOT_CONFIRMED')`),
    index('segment_issue_region_status_ix').on(t.regionId, t.status),
  ],
);

export const report = core.table(
  'report',
  {
    id: id(),
    publicId: text('public_id').notNull(),
    publicCode: text('public_code').notNull(),
    regionId: ref('region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    deviceId: ref('device_id').references(() => device.id, { onDelete: 'set null' }),
    clientReportId: uuid('client_report_id').notNull(),
    geom: Point('geom').notNull(),
    accuracyM: real('accuracy_m'),
    locationSource: text('location_source').notNull(),
    edgeGroupId: ref('edge_group_id').references(() => edgeGroup.id, { onDelete: 'set null' }),
    note: text('note'),
    aiStatus: text('ai_status').notNull().default('PENDING'),
    aiCategory: text('ai_category'),
    aiConfidence: real('ai_confidence'),
    aiRationaleKo: text('ai_rationale_ko'),
    aiModel: text('ai_model'),
    aiClassifiedAt: timestamp('ai_classified_at', { withTimezone: true }),
    deviceAiHint: jsonb('device_ai_hint'),
    finalType: text('final_type'),
    status: text('status').notNull().default('RECEIVED'),
    issueId: ref('issue_id').references(() => segmentIssue.id, { onDelete: 'set null' }),
    duplicateOf: ref('duplicate_of').references((): AnyPgColumn => report.id, {
      onDelete: 'set null',
    }),
    duplicateCandidateIds: bigint('duplicate_candidate_ids', { mode: 'number' })
      .array()
      .notNull()
      .default(sql`'{}'::bigint[]`),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    rowVersion: rowVersion(),
    isDemo: isDemo(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('report_public_id_uq').on(t.publicId),
    unique('report_public_code_uq').on(t.publicCode),
    unique('report_device_client_uq').on(t.deviceId, t.clientReportId),
    publicIdCheck('report', 'rp'),
    ck('report_public_code_ck', `"public_code" ~ '^R-[0-9A-Z]{4}-[0-9A-Z]{2}$'`),
    oneOf('report_location_source_ck', 'location_source', L.location_source),
    oneOf('report_ai_status_ck', 'ai_status', R.report_ai_status),
    oneOf('report_ai_category_ck', 'ai_category', R.report_category, { nullable: true }),
    oneOf('report_final_type_ck', 'final_type', R.report_category, { nullable: true }),
    oneOf('report_status_ck', 'status', R.report_status),
    ck('report_linked_issue_ck', `"status" <> 'LINKED' OR "issue_id" IS NOT NULL`),
    ck('report_duplicate_of_ck', `"status" <> 'DUPLICATE' OR "duplicate_of" IS NOT NULL`),
    ck(
      'report_classified_ck',
      `"ai_status" <> 'CLASSIFIED' OR ("ai_category" IS NOT NULL AND "ai_confidence" IS NOT NULL)`,
    ),
    ck(
      'report_ai_confidence_ck',
      `"ai_confidence" IS NULL OR ("ai_confidence" >= 0 AND "ai_confidence" <= 1)`,
    ),
    ck('report_note_len_ck', `"note" IS NULL OR char_length("note") <= 300`),
    ck(
      'report_ai_rationale_len_ck',
      `"ai_rationale_ko" IS NULL OR char_length("ai_rationale_ko") <= 80`,
    ),
    ck('report_accuracy_m_ck', `"accuracy_m" IS NULL OR "accuracy_m" >= 0`),
    index('report_geom_gix').using('gist', t.geom),
    index('report_region_status_created_ix').on(t.regionId, t.status, t.createdAt.desc()),
    index('report_review_queue_ix')
      .on(t.regionId, t.aiStatus)
      .where(sql`ai_status IN ('UNCERTAIN', 'FAILED')`),
    index('report_issue_id_ix').on(t.issueId),
  ],
);

export const reportPhoto = core.table(
  'report_photo',
  {
    id: id(),
    publicId: text('public_id').notNull(),
    reportId: ref('report_id')
      .notNull()
      .references(() => report.id, { onDelete: 'cascade' }),
    quarantineKey: text('quarantine_key'),
    objectKey: text('object_key'),
    blurStatus: text('blur_status').notNull().default('PENDING'),
    facesBlurred: integer('faces_blurred'),
    platesBlurred: integer('plates_blurred'),
    exifStripped: boolean('exif_stripped').notNull().default(false),
    bytes: integer('bytes').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    reviewState: text('review_state').notNull().default('PENDING'),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('report_photo_public_id_uq').on(t.publicId),
    unique('report_photo_report_id_uq').on(t.reportId),
    publicIdCheck('report_photo', 'ph'),
    oneOf('report_photo_blur_status_ck', 'blur_status', R.blur_status),
    oneOf('report_photo_review_state_ck', 'review_state', L.photo_review_state),
    ck(
      'report_photo_blurred_ck',
      `"blur_status" <> 'BLURRED' OR ("object_key" IS NOT NULL AND "exif_stripped")`,
    ),
    ck('report_photo_failed_ck', `"blur_status" <> 'FAILED' OR "object_key" IS NULL`),
    ck('report_photo_size_ck', `"bytes" > 0 AND "width" > 0 AND "height" > 0`),
  ],
);

export const reportTransition = core.table(
  'report_transition',
  {
    id: id(),
    reportId: ref('report_id')
      .notNull()
      .references(() => report.id, { onDelete: 'cascade' }),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    actorType: text('actor_type').notNull(),
    actorId: ref('actor_id'),
    reason: text('reason'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    oneOf('report_transition_from_status_ck', 'from_status', R.report_status, { nullable: true }),
    oneOf('report_transition_to_status_ck', 'to_status', R.report_status),
    oneOf('report_transition_actor_type_ck', 'actor_type', L.transition_actor_type),
    index('report_transition_report_at_ix').on(t.reportId, t.at),
  ],
);

export const inspection = core.table(
  'inspection',
  {
    id: id(),
    issueId: ref('issue_id')
      .notNull()
      .references(() => segmentIssue.id, { onDelete: 'restrict' }),
    inspectorId: ref('inspector_id')
      .notNull()
      .references(() => adminUser.id, { onDelete: 'restrict' }),
    inspectedAt: timestamp('inspected_at', { withTimezone: true }).notNull(),
    result: text('result').notNull(),
    defectCategory: text('defect_category'),
    severity: smallint('severity'),
    measurements: jsonb('measurements').notNull().default({}),
    note: text('note'),
    photoKeys: text('photo_keys')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    isDemo: isDemo(),
    createdAt: createdAt(),
  },
  (t) => [
    oneOf('inspection_result_ck', 'result', R.inspection_result),
    oneOf('inspection_defect_category_ck', 'defect_category', R.report_category, {
      nullable: true,
    }),
    oneOf('inspection_severity_ck', 'severity', R.inspection_severity, { nullable: true }),
    index('inspection_issue_inspected_ix').on(t.issueId, t.inspectedAt),
  ],
);

export const improvementAction = core.table(
  'improvement_action',
  {
    id: id(),
    publicId: text('public_id').notNull(),
    issueId: ref('issue_id')
      .notNull()
      .references(() => segmentIssue.id, { onDelete: 'restrict' }),
    actionType: text('action_type').notNull(),
    description: text('description').notNull(),
    plannedAt: date('planned_at').notNull(),
    doneAt: date('done_at'),
    recheckDueAt: date('recheck_due_at').notNull(),
    recheckAt: date('recheck_at'),
    recheckResult: text('recheck_result'),
    actorId: ref('actor_id')
      .notNull()
      .references(() => adminUser.id, { onDelete: 'restrict' }),
    rowVersion: rowVersion(),
    isDemo: isDemo(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('improvement_action_public_id_uq').on(t.publicId),
    publicIdCheck('improvement_action', '[a-z]{2}'),
    oneOf('improvement_action_action_type_ck', 'action_type', R.action_type),
    oneOf('improvement_action_recheck_result_ck', 'recheck_result', R.recheck_result, {
      nullable: true,
    }),
    ck('improvement_action_recheck_due_ck', `"recheck_due_at" >= "planned_at"`),
    index('improvement_action_recheck_due_ix')
      .on(t.recheckDueAt)
      .where(sql`recheck_at IS NULL`),
    index('improvement_action_issue_id_ix').on(t.issueId),
  ],
);

export const prioritySnapshot = core.table(
  'priority_snapshot',
  {
    id: id(),
    regionId: ref('region_id')
      .notNull()
      .references(() => region.id, { onDelete: 'restrict' }),
    edgeGroupId: ref('edge_group_id')
      .notNull()
      .references(() => edgeGroup.id, { onDelete: 'cascade' }),
    policyVersion: text('policy_version').notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
    score: real('score').notNull(),
    vulnerabilityLevel: text('vulnerability_level').notNull(),
    priorityCategory: text('priority_category'),
    scoreBreakdown: jsonb('score_breakdown').notNull(),
    isLatest: boolean('is_latest').notNull().default(false),
    isDemo: isDemo(),
    createdAt: createdAt(),
  },
  (t) => [
    ck('priority_snapshot_score_ck', `"score" >= 0 AND "score" <= 100`),
    oneOf('priority_snapshot_vulnerability_ck', 'vulnerability_level', R.vulnerability_level),
    oneOf('priority_snapshot_category_ck', 'priority_category', R.priority_category, {
      nullable: true,
    }),
    uniqueIndex('priority_snapshot_latest_uq')
      .on(t.edgeGroupId)
      .where(sql`is_latest`),
    index('priority_snapshot_region_ix').on(t.regionId, t.computedAt),
  ],
);

export const usageDailyEdge = core.table(
  'usage_daily_edge',
  {
    day: date('day').notNull(),
    edgeId: ref('edge_id')
      .notNull()
      .references(() => pedEdge.id, { onDelete: 'cascade' }),
    requestCount: integer('request_count').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'usage_daily_edge_pk', columns: [t.day, t.edgeId] }),
    ck('usage_daily_edge_request_count_ck', `"request_count" >= 0`),
    index('usage_daily_edge_day_brin').using('brin', t.day),
  ],
);

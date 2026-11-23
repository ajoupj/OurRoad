CREATE SCHEMA IF NOT EXISTS "core";

CREATE SCHEMA IF NOT EXISTS "ops";

CREATE SCHEMA IF NOT EXISTS "staging";

CREATE TABLE "core"."admin_session" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."admin_session_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" bigint NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"idle_expires_at" timestamp with time zone NOT NULL,
	"ip_hash" "bytea",
	"revoked_at" timestamp with time zone,
	CONSTRAINT "admin_session_token_hash_uq" UNIQUE("token_hash")
);

CREATE TABLE "core"."admin_user" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."admin_user_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"public_id" text NOT NULL,
	"organization_id" bigint NOT NULL,
	"email" "citext" NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"password_hash" text NOT NULL,
	"totp_secret_enc" "bytea",
	"is_active" boolean DEFAULT true NOT NULL,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_user_public_id_uq" UNIQUE("public_id"),
	CONSTRAINT "admin_user_email_uq" UNIQUE("email"),
	CONSTRAINT "admin_user_public_id_ck" CHECK ("public_id" ~ '^[a-z]{2}_[0-9A-HJKMNP-TV-Z]{26}$'),
	CONSTRAINT "admin_user_role_ck" CHECK ("role" IN ('OPERATOR', 'MUNI_ADMIN', 'MUNI_OFFICER', 'FIELD_SURVEYOR', 'MUNI_VIEWER')),
	CONSTRAINT "admin_user_failed_logins_ck" CHECK ("failed_logins" >= 0)
);

CREATE TABLE "core"."bus_route" (
	"route_id" text PRIMARY KEY NOT NULL,
	"route_no" text NOT NULL,
	"route_type" text NOT NULL,
	"start_station_id" text,
	"end_station_id" text,
	"synced_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "core"."bus_route_station" (
	"route_id" text NOT NULL,
	"seq" integer NOT NULL,
	"station_id" text NOT NULL,
	"turn_point" boolean DEFAULT false NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bus_route_station_pk" PRIMARY KEY("route_id","seq"),
	CONSTRAINT "bus_route_station_seq_ck" CHECK ("seq" >= 1)
);

CREATE TABLE "core"."bus_station" (
	"station_id" text PRIMARY KEY NOT NULL,
	"region_id" bigint NOT NULL,
	"name" text NOT NULL,
	"mobile_no" text,
	"geom" geometry(Point,4326) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "core"."device" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."device_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"token_hash" "bytea" NOT NULL,
	"platform" text NOT NULL,
	"app_version" text NOT NULL,
	"abuse_score" integer DEFAULT 0 NOT NULL,
	"blocked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_date" date DEFAULT CURRENT_DATE NOT NULL,
	CONSTRAINT "device_token_hash_uq" UNIQUE("token_hash"),
	CONSTRAINT "device_platform_ck" CHECK ("platform" IN ('ios', 'android'))
);

CREATE TABLE "core"."edge_attribute_evidence" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."edge_attribute_evidence_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"edge_id" bigint NOT NULL,
	"attribute" text NOT NULL,
	"value_num" double precision,
	"value_text" text,
	"status" text NOT NULL,
	"source_type" text NOT NULL,
	"source_ref" text NOT NULL,
	"observed_at" date NOT NULL,
	"verified_at" date,
	"valid_until" date,
	"confidence" text NOT NULL,
	"superseded_by" bigint,
	"policy_version" text,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "edge_attribute_evidence_attribute_ck" CHECK ("attribute" IN ('STAIRS', 'SLOPE', 'KERB', 'WIDTH', 'DISCONTINUITY', 'CONSTRUCTION', 'PASSABLE', 'SURFACE', 'TACTILE')),
	CONSTRAINT "edge_attribute_evidence_status_ck" CHECK ("status" IN ('CONFIRMED_OK', 'CONFIRMED_VIOLATION', 'UNKNOWN')),
	CONSTRAINT "edge_attribute_evidence_source_type_ck" CHECK ("source_type" IN ('FIELD_SURVEY', 'PUBLIC_DATA', 'OSM', 'VERIFIED_REPORT', 'INSPECTION', 'SATELLITE_DERIVED')),
	CONSTRAINT "edge_attribute_evidence_confidence_ck" CHECK ("confidence" IN ('HIGH', 'MEDIUM', 'LOW')),
	CONSTRAINT "edge_attribute_evidence_satellite_ck" CHECK (NOT ("source_type" = 'SATELLITE_DERIVED' AND "attribute" IN ('PASSABLE', 'STAIRS', 'SLOPE', 'KERB', 'WIDTH', 'DISCONTINUITY', 'CONSTRUCTION'))),
	CONSTRAINT "edge_attribute_evidence_osm_ck" CHECK (NOT ("source_type" = 'OSM' AND "status" = 'CONFIRMED_OK')),
	CONSTRAINT "edge_attribute_evidence_superseded_ck" CHECK ("superseded_by" IS NULL OR "superseded_by" <> "id")
);

CREATE TABLE "core"."edge_env_metric" (
	"edge_id" bigint NOT NULL,
	"metric" text NOT NULL,
	"value" real NOT NULL,
	"percentile" real,
	"scene_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"observed_date_from" date,
	"observed_date_to" date,
	"method_version" text NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "edge_env_metric_pk" PRIMARY KEY("edge_id","metric","method_version"),
	CONSTRAINT "edge_env_metric_metric_ck" CHECK ("metric" IN ('LST_C', 'NDVI', 'DEM_SLOPE_PCT')),
	CONSTRAINT "edge_env_metric_percentile_ck" CHECK ("percentile" IS NULL OR ("percentile" >= 0 AND "percentile" <= 1))
);

CREATE TABLE "core"."edge_group" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."edge_group_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"public_id" text NOT NULL,
	"region_id" bigint NOT NULL,
	"name" text,
	"geom" geometry(MultiLineString,4326) NOT NULL,
	"length_m" double precision NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "edge_group_public_id_uq" UNIQUE("public_id"),
	CONSTRAINT "edge_group_public_id_ck" CHECK ("public_id" ~ '^eg_[0-9A-HJKMNP-TV-Z]{26}$'),
	CONSTRAINT "edge_group_length_m_ck" CHECK ("length_m" >= 0)
);

CREATE TABLE "core"."facility" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."facility_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"public_id" text NOT NULL,
	"region_id" bigint NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"geom" geometry(Point,4326) NOT NULL,
	"entrance_geom" geometry(Point,4326),
	"accessibility" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_type" text NOT NULL,
	"source_ref" text,
	"observed_at" date NOT NULL,
	"verified_at" date,
	"status" text DEFAULT 'UNKNOWN' NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "facility_public_id_uq" UNIQUE("public_id"),
	CONSTRAINT "facility_public_id_ck" CHECK ("public_id" ~ '^fc_[0-9A-HJKMNP-TV-Z]{26}$'),
	CONSTRAINT "facility_type_ck" CHECK ("type" IN ('REST_AREA', 'SHELTER', 'TOILET_ACCESSIBLE', 'TOILET_PUBLIC', 'ELEVATOR', 'RAMP', 'ACCESSIBLE_ENTRANCE', 'OTHER')),
	CONSTRAINT "facility_source_type_ck" CHECK ("source_type" IN ('FIELD_SURVEY', 'PUBLIC_DATA', 'OSM', 'VERIFIED_REPORT', 'INSPECTION', 'SATELLITE_DERIVED')),
	CONSTRAINT "facility_status_ck" CHECK ("status" IN ('ACTIVE', 'INACTIVE', 'UNKNOWN'))
);

CREATE TABLE "core"."field_survey_record" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."field_survey_record_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"region_id" bigint NOT NULL,
	"import_id" text NOT NULL,
	"record_id" text NOT NULL,
	"surveyor_code" text NOT NULL,
	"surveyed_at" timestamp with time zone NOT NULL,
	"geom" geometry(Point,4326) NOT NULL,
	"end_geom" geometry(Point,4326),
	"matched_edge_id" bigint,
	"match_distance_m" real,
	"passable" boolean,
	"stairs_present" boolean,
	"step_count" integer,
	"kerb_height_cm" real,
	"slope_pct" real,
	"effective_width_m" real,
	"tactile_paving" text,
	"surface" text,
	"stop_facility" jsonb,
	"photo_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"note" text,
	"validation_errors" jsonb,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "field_survey_record_slope_pct_ck" CHECK ("slope_pct" IS NULL OR "slope_pct" BETWEEN -30 AND 30),
	CONSTRAINT "field_survey_record_kerb_height_cm_ck" CHECK ("kerb_height_cm" IS NULL OR "kerb_height_cm" BETWEEN 0 AND 50),
	CONSTRAINT "field_survey_record_effective_width_m_ck" CHECK ("effective_width_m" IS NULL OR "effective_width_m" BETWEEN 0 AND 10),
	CONSTRAINT "field_survey_record_step_count_ck" CHECK ("step_count" IS NULL OR "step_count" >= 0),
	CONSTRAINT "field_survey_record_tactile_paving_ck" CHECK ("tactile_paving" IS NULL OR "tactile_paving" IN ('PRESENT', 'ABSENT', 'DAMAGED'))
);

CREATE TABLE "core"."improvement_action" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."improvement_action_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"public_id" text NOT NULL,
	"issue_id" bigint NOT NULL,
	"action_type" text NOT NULL,
	"description" text NOT NULL,
	"planned_at" date NOT NULL,
	"done_at" date,
	"recheck_due_at" date NOT NULL,
	"recheck_at" date,
	"recheck_result" text,
	"actor_id" bigint NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "improvement_action_public_id_uq" UNIQUE("public_id"),
	CONSTRAINT "improvement_action_public_id_ck" CHECK ("public_id" ~ '^[a-z]{2}_[0-9A-HJKMNP-TV-Z]{26}$'),
	CONSTRAINT "improvement_action_action_type_ck" CHECK ("action_type" IN ('REPAIR', 'TEMP_SIGNAGE', 'DETOUR_GUIDE', 'FACILITY_INSTALL', 'OTHER')),
	CONSTRAINT "improvement_action_recheck_result_ck" CHECK ("recheck_result" IS NULL OR "recheck_result" IN ('PASSED', 'FAILED')),
	CONSTRAINT "improvement_action_recheck_due_ck" CHECK ("recheck_due_at" >= "planned_at")
);

CREATE TABLE "core"."inspection" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."inspection_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"issue_id" bigint NOT NULL,
	"inspector_id" bigint NOT NULL,
	"inspected_at" timestamp with time zone NOT NULL,
	"result" text NOT NULL,
	"defect_category" text,
	"severity" smallint,
	"measurements" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" text,
	"photo_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_result_ck" CHECK ("result" IN ('DEFECT_CONFIRMED', 'NO_DEFECT', 'NEEDS_RECHECK')),
	CONSTRAINT "inspection_defect_category_ck" CHECK ("defect_category" IS NULL OR "defect_category" IN ('STAIRS_STEP', 'STEEP_SLOPE', 'KERB_GAP', 'SIDEWALK_DAMAGE', 'SIDEWALK_DISCONTINUITY', 'CONSTRUCTION', 'OBSTRUCTION', 'TACTILE_PAVING', 'RAMP_ELEVATOR_FAULT', 'CROSSING_SIGNAL', 'REST_FACILITY', 'OTHER')),
	CONSTRAINT "inspection_severity_ck" CHECK ("severity" IS NULL OR "severity" IN (1, 2, 3))
);

CREATE TABLE "core"."organization" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."organization_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"region_id" bigint NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_region_name_uq" UNIQUE("region_id","name"),
	CONSTRAINT "organization_kind_ck" CHECK ("kind" IN ('MUNICIPALITY', 'PUBLIC_AGENCY', 'OPERATOR_TEAM'))
);

CREATE TABLE "core"."ped_edge" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."ped_edge_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"region_id" bigint NOT NULL,
	"source" bigint NOT NULL,
	"target" bigint NOT NULL,
	"edge_group_id" bigint,
	"geom" geometry(LineString,4326) NOT NULL,
	"length_m" double precision NOT NULL,
	"cost" double precision NOT NULL,
	"reverse_cost" double precision NOT NULL,
	"highway" text NOT NULL,
	"is_steps" boolean DEFAULT false NOT NULL,
	"is_crossing" boolean DEFAULT false NOT NULL,
	"osm_way_id" bigint,
	"network_version" text NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ped_edge_length_m_ck" CHECK ("length_m" > 0),
	CONSTRAINT "ped_edge_cost_ck" CHECK ("cost" > 0 OR "cost" = -1),
	CONSTRAINT "ped_edge_reverse_cost_ck" CHECK ("reverse_cost" > 0 OR "reverse_cost" = -1)
);

CREATE TABLE "core"."ped_node" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."ped_node_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"region_id" bigint NOT NULL,
	"geom" geometry(Point,4326) NOT NULL,
	"node_kind" text DEFAULT 'PLAIN' NOT NULL,
	"osm_node_id" bigint,
	"crossing_signal" text,
	"has_audio_signal" boolean,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ped_node_node_kind_ck" CHECK ("node_kind" IN ('PLAIN', 'CROSSING', 'KERB', 'ELEVATOR', 'ENTRANCE', 'BUS_STOP_ACCESS'))
);

CREATE TABLE "core"."priority_snapshot" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."priority_snapshot_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"region_id" bigint NOT NULL,
	"edge_group_id" bigint NOT NULL,
	"policy_version" text NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"score" real NOT NULL,
	"vulnerability_level" text NOT NULL,
	"priority_category" text,
	"score_breakdown" jsonb NOT NULL,
	"is_latest" boolean DEFAULT false NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "priority_snapshot_score_ck" CHECK ("score" >= 0 AND "score" <= 100),
	CONSTRAINT "priority_snapshot_vulnerability_ck" CHECK ("vulnerability_level" IN ('VERY_HIGH', 'HIGH', 'CAUTION', 'GOOD', 'NO_DATA')),
	CONSTRAINT "priority_snapshot_category_ck" CHECK ("priority_category" IS NULL OR "priority_category" IN ('STAIRS_SLOPE', 'DAMAGE_DISCONTINUITY', 'HEAT_SHELTER'))
);

CREATE TABLE "core"."region" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."region_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"code" text NOT NULL,
	"name" text NOT NULL,
	"boundary" geometry(MultiPolygon,4326),
	"service_buffer_m" integer DEFAULT 2000 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "region_code_uq" UNIQUE("code"),
	CONSTRAINT "region_code_ck" CHECK ("code" ~ '^[a-z][a-z0-9-]{1,30}$'),
	CONSTRAINT "region_service_buffer_m_ck" CHECK ("service_buffer_m" > 0)
);

CREATE TABLE "core"."report" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."report_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"public_id" text NOT NULL,
	"public_code" text NOT NULL,
	"region_id" bigint NOT NULL,
	"device_id" bigint,
	"client_report_id" uuid NOT NULL,
	"geom" geometry(Point,4326) NOT NULL,
	"accuracy_m" real,
	"location_source" text NOT NULL,
	"edge_group_id" bigint,
	"note" text,
	"ai_status" text DEFAULT 'PENDING' NOT NULL,
	"ai_category" text,
	"ai_confidence" real,
	"ai_rationale_ko" text,
	"ai_model" text,
	"ai_classified_at" timestamp with time zone,
	"final_type" text,
	"status" text DEFAULT 'RECEIVED' NOT NULL,
	"issue_id" bigint,
	"duplicate_of" bigint,
	"duplicate_candidate_ids" bigint[] DEFAULT '{}'::bigint[] NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_public_id_uq" UNIQUE("public_id"),
	CONSTRAINT "report_public_code_uq" UNIQUE("public_code"),
	CONSTRAINT "report_device_client_uq" UNIQUE("device_id","client_report_id"),
	CONSTRAINT "report_public_id_ck" CHECK ("public_id" ~ '^rp_[0-9A-HJKMNP-TV-Z]{26}$'),
	CONSTRAINT "report_public_code_ck" CHECK ("public_code" ~ '^R-[0-9A-Z]{4}-[0-9A-Z]{2}$'),
	CONSTRAINT "report_location_source_ck" CHECK ("location_source" IN ('GNSS', 'MAP_PICK')),
	CONSTRAINT "report_ai_status_ck" CHECK ("ai_status" IN ('PENDING', 'CLASSIFIED', 'UNCERTAIN', 'FAILED')),
	CONSTRAINT "report_ai_category_ck" CHECK ("ai_category" IS NULL OR "ai_category" IN ('STAIRS_STEP', 'STEEP_SLOPE', 'KERB_GAP', 'SIDEWALK_DAMAGE', 'SIDEWALK_DISCONTINUITY', 'CONSTRUCTION', 'OBSTRUCTION', 'TACTILE_PAVING', 'RAMP_ELEVATOR_FAULT', 'CROSSING_SIGNAL', 'REST_FACILITY', 'OTHER')),
	CONSTRAINT "report_final_type_ck" CHECK ("final_type" IS NULL OR "final_type" IN ('STAIRS_STEP', 'STEEP_SLOPE', 'KERB_GAP', 'SIDEWALK_DAMAGE', 'SIDEWALK_DISCONTINUITY', 'CONSTRUCTION', 'OBSTRUCTION', 'TACTILE_PAVING', 'RAMP_ELEVATOR_FAULT', 'CROSSING_SIGNAL', 'REST_FACILITY', 'OTHER')),
	CONSTRAINT "report_status_ck" CHECK ("status" IN ('RECEIVED', 'IN_REVIEW', 'LINKED', 'REJECTED', 'DUPLICATE')),
	CONSTRAINT "report_linked_issue_ck" CHECK ("status" <> 'LINKED' OR "issue_id" IS NOT NULL),
	CONSTRAINT "report_duplicate_of_ck" CHECK ("status" <> 'DUPLICATE' OR "duplicate_of" IS NOT NULL),
	CONSTRAINT "report_classified_ck" CHECK ("ai_status" <> 'CLASSIFIED' OR ("ai_category" IS NOT NULL AND "ai_confidence" IS NOT NULL)),
	CONSTRAINT "report_ai_confidence_ck" CHECK ("ai_confidence" IS NULL OR ("ai_confidence" >= 0 AND "ai_confidence" <= 1)),
	CONSTRAINT "report_note_len_ck" CHECK ("note" IS NULL OR char_length("note") <= 300),
	CONSTRAINT "report_ai_rationale_len_ck" CHECK ("ai_rationale_ko" IS NULL OR char_length("ai_rationale_ko") <= 80),
	CONSTRAINT "report_accuracy_m_ck" CHECK ("accuracy_m" IS NULL OR "accuracy_m" >= 0)
);

CREATE TABLE "core"."report_photo" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."report_photo_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"public_id" text NOT NULL,
	"report_id" bigint NOT NULL,
	"quarantine_key" text,
	"object_key" text,
	"blur_status" text DEFAULT 'PENDING' NOT NULL,
	"faces_blurred" integer,
	"plates_blurred" integer,
	"exif_stripped" boolean DEFAULT false NOT NULL,
	"bytes" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"review_state" text DEFAULT 'PENDING' NOT NULL,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_photo_public_id_uq" UNIQUE("public_id"),
	CONSTRAINT "report_photo_report_id_uq" UNIQUE("report_id"),
	CONSTRAINT "report_photo_public_id_ck" CHECK ("public_id" ~ '^ph_[0-9A-HJKMNP-TV-Z]{26}$'),
	CONSTRAINT "report_photo_blur_status_ck" CHECK ("blur_status" IN ('PENDING', 'BLURRED', 'FAILED')),
	CONSTRAINT "report_photo_review_state_ck" CHECK ("review_state" IN ('PENDING', 'OK', 'HIDDEN')),
	CONSTRAINT "report_photo_blurred_ck" CHECK ("blur_status" <> 'BLURRED' OR ("object_key" IS NOT NULL AND "exif_stripped")),
	CONSTRAINT "report_photo_failed_ck" CHECK ("blur_status" <> 'FAILED' OR "object_key" IS NULL),
	CONSTRAINT "report_photo_size_ck" CHECK ("bytes" > 0 AND "width" > 0 AND "height" > 0)
);

CREATE TABLE "core"."report_transition" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."report_transition_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"report_id" bigint NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" bigint,
	"reason" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_transition_from_status_ck" CHECK ("from_status" IS NULL OR "from_status" IN ('RECEIVED', 'IN_REVIEW', 'LINKED', 'REJECTED', 'DUPLICATE')),
	CONSTRAINT "report_transition_to_status_ck" CHECK ("to_status" IN ('RECEIVED', 'IN_REVIEW', 'LINKED', 'REJECTED', 'DUPLICATE')),
	CONSTRAINT "report_transition_actor_type_ck" CHECK ("actor_type" IN ('DEVICE', 'ADMIN', 'SYSTEM'))
);

CREATE TABLE "core"."satellite_scene" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."satellite_scene_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"collection" text NOT NULL,
	"scene_id" text NOT NULL,
	"acquired_at" timestamp with time zone NOT NULL,
	"cloud_cover" real,
	"aoi_region_id" bigint NOT NULL,
	"license" text NOT NULL,
	"processing_version" text NOT NULL,
	"stac_href" text NOT NULL,
	"tile_prefix" text,
	"tiles_active" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "satellite_scene_collection_scene_version_uq" UNIQUE("collection","scene_id","processing_version"),
	CONSTRAINT "satellite_scene_collection_ck" CHECK ("collection" IN ('LANDSAT_C2_L2_ST', 'SENTINEL2_L2A', 'COP_DEM_GLO30')),
	CONSTRAINT "satellite_scene_cloud_cover_ck" CHECK ("cloud_cover" IS NULL OR ("cloud_cover" >= 0 AND "cloud_cover" <= 100))
);

CREATE TABLE "core"."segment_issue" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."segment_issue_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"public_id" text NOT NULL,
	"region_id" bigint NOT NULL,
	"edge_group_id" bigint NOT NULL,
	"category" text NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"report_count" integer DEFAULT 0 NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "segment_issue_public_id_uq" UNIQUE("public_id"),
	CONSTRAINT "segment_issue_public_id_ck" CHECK ("public_id" ~ '^is_[0-9A-HJKMNP-TV-Z]{26}$'),
	CONSTRAINT "segment_issue_category_ck" CHECK ("category" IN ('STAIRS_STEP', 'STEEP_SLOPE', 'KERB_GAP', 'SIDEWALK_DAMAGE', 'SIDEWALK_DISCONTINUITY', 'CONSTRUCTION', 'OBSTRUCTION', 'TACTILE_PAVING', 'RAMP_ELEVATOR_FAULT', 'CROSSING_SIGNAL', 'REST_FACILITY', 'OTHER')),
	CONSTRAINT "segment_issue_status_ck" CHECK ("status" IN ('OPEN', 'INSPECTION_PENDING', 'CONFIRMED', 'NOT_CONFIRMED', 'ACTION_PLANNED', 'ACTION_DONE', 'RECHECK_PENDING', 'RESOLVED', 'REOPENED')),
	CONSTRAINT "segment_issue_report_count_ck" CHECK ("report_count" >= 0)
);

CREATE TABLE "core"."usage_daily_edge" (
	"day" date NOT NULL,
	"edge_id" bigint NOT NULL,
	"request_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_daily_edge_pk" PRIMARY KEY("day","edge_id"),
	CONSTRAINT "usage_daily_edge_request_count_ck" CHECK ("request_count" >= 0)
);

CREATE TABLE "ops"."audit_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ops"."audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" bigint,
	"actor_role" text,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip_hash" "bytea",
	"request_id" text,
	CONSTRAINT "audit_log_actor_role_ck" CHECK ("actor_role" IS NULL OR "actor_role" IN ('OPERATOR', 'MUNI_ADMIN', 'MUNI_OFFICER', 'FIELD_SURVEYOR', 'MUNI_VIEWER'))
);

CREATE TABLE "ops"."data_source" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ops"."data_source_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"key" text NOT NULL,
	"name" text NOT NULL,
	"provider" text NOT NULL,
	"license" text NOT NULL,
	"url" text,
	"refresh_policy" text,
	"accepted_for_ok" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "data_source_key_uq" UNIQUE("key"),
	CONSTRAINT "data_source_key_ck" CHECK ("key" ~ '^[a-z][a-z0-9_]{1,40}$')
);

CREATE TABLE "ops"."idempotency_key" (
	"scope" text NOT NULL,
	"key" uuid NOT NULL,
	"request_hash" "bytea" NOT NULL,
	"response_status" integer NOT NULL,
	"response_body" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_key_pk" PRIMARY KEY("scope","key")
);

CREATE TABLE "ops"."ingest_run" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ops"."ingest_run_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"data_source_id" bigint NOT NULL,
	"job_name" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'RUNNING' NOT NULL,
	"input_checksum" text,
	"record_count" integer,
	"stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	CONSTRAINT "ingest_run_status_ck" CHECK ("status" IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED_DUPLICATE')),
	CONSTRAINT "ingest_run_record_count_ck" CHECK ("record_count" IS NULL OR "record_count" >= 0)
);

CREATE TABLE "ops"."policy_version" (
	"version" text PRIMARY KEY NOT NULL,
	"based_on" text,
	"values" jsonb NOT NULL,
	"reason" text NOT NULL,
	"created_by" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_active" boolean DEFAULT false NOT NULL,
	CONSTRAINT "policy_version_version_ck" CHECK ("version" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[.][0-9]+$'),
	CONSTRAINT "policy_version_values_ck" CHECK (jsonb_typeof("values") = 'object')
);

CREATE TABLE "ops"."rate_limit_counter" (
	"bucket" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rate_limit_counter_pk" PRIMARY KEY("bucket","window_start"),
	CONSTRAINT "rate_limit_counter_count_ck" CHECK ("count" >= 0)
);

CREATE TABLE "ops"."transit_arrival_cache" (
	"station_id" text NOT NULL,
	"route_id" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"last_success_at" timestamp with time zone,
	"payload" jsonb,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fail_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "transit_arrival_cache_pk" PRIMARY KEY("station_id","route_id"),
	CONSTRAINT "transit_arrival_cache_fail_count_ck" CHECK ("fail_count" >= 0)
);

ALTER TABLE "core"."admin_session" ADD CONSTRAINT "admin_session_user_id_admin_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "core"."admin_user"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "core"."admin_user" ADD CONSTRAINT "admin_user_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "core"."organization"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."bus_route_station" ADD CONSTRAINT "bus_route_station_route_id_bus_route_route_id_fk" FOREIGN KEY ("route_id") REFERENCES "core"."bus_route"("route_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "core"."bus_route_station" ADD CONSTRAINT "bus_route_station_station_id_bus_station_station_id_fk" FOREIGN KEY ("station_id") REFERENCES "core"."bus_station"("station_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."bus_station" ADD CONSTRAINT "bus_station_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."edge_attribute_evidence" ADD CONSTRAINT "edge_attribute_evidence_edge_id_ped_edge_id_fk" FOREIGN KEY ("edge_id") REFERENCES "core"."ped_edge"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "core"."edge_attribute_evidence" ADD CONSTRAINT "edge_attribute_evidence_superseded_by_fk" FOREIGN KEY ("superseded_by") REFERENCES "core"."edge_attribute_evidence"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "core"."edge_env_metric" ADD CONSTRAINT "edge_env_metric_edge_id_ped_edge_id_fk" FOREIGN KEY ("edge_id") REFERENCES "core"."ped_edge"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "core"."edge_group" ADD CONSTRAINT "edge_group_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."facility" ADD CONSTRAINT "facility_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."field_survey_record" ADD CONSTRAINT "field_survey_record_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."field_survey_record" ADD CONSTRAINT "field_survey_record_matched_edge_id_ped_edge_id_fk" FOREIGN KEY ("matched_edge_id") REFERENCES "core"."ped_edge"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "core"."improvement_action" ADD CONSTRAINT "improvement_action_issue_id_segment_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "core"."segment_issue"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."improvement_action" ADD CONSTRAINT "improvement_action_actor_id_admin_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "core"."admin_user"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."inspection" ADD CONSTRAINT "inspection_issue_id_segment_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "core"."segment_issue"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."inspection" ADD CONSTRAINT "inspection_inspector_id_admin_user_id_fk" FOREIGN KEY ("inspector_id") REFERENCES "core"."admin_user"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."organization" ADD CONSTRAINT "organization_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."ped_edge" ADD CONSTRAINT "ped_edge_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."ped_edge" ADD CONSTRAINT "ped_edge_source_ped_node_id_fk" FOREIGN KEY ("source") REFERENCES "core"."ped_node"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."ped_edge" ADD CONSTRAINT "ped_edge_target_ped_node_id_fk" FOREIGN KEY ("target") REFERENCES "core"."ped_node"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."ped_edge" ADD CONSTRAINT "ped_edge_edge_group_id_edge_group_id_fk" FOREIGN KEY ("edge_group_id") REFERENCES "core"."edge_group"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "core"."ped_node" ADD CONSTRAINT "ped_node_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."priority_snapshot" ADD CONSTRAINT "priority_snapshot_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."priority_snapshot" ADD CONSTRAINT "priority_snapshot_edge_group_id_edge_group_id_fk" FOREIGN KEY ("edge_group_id") REFERENCES "core"."edge_group"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "core"."report" ADD CONSTRAINT "report_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."report" ADD CONSTRAINT "report_device_id_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "core"."device"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "core"."report" ADD CONSTRAINT "report_edge_group_id_edge_group_id_fk" FOREIGN KEY ("edge_group_id") REFERENCES "core"."edge_group"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "core"."report" ADD CONSTRAINT "report_issue_id_segment_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "core"."segment_issue"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "core"."report" ADD CONSTRAINT "report_duplicate_of_report_id_fk" FOREIGN KEY ("duplicate_of") REFERENCES "core"."report"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "core"."report_photo" ADD CONSTRAINT "report_photo_report_id_report_id_fk" FOREIGN KEY ("report_id") REFERENCES "core"."report"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "core"."report_transition" ADD CONSTRAINT "report_transition_report_id_report_id_fk" FOREIGN KEY ("report_id") REFERENCES "core"."report"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "core"."satellite_scene" ADD CONSTRAINT "satellite_scene_aoi_region_id_region_id_fk" FOREIGN KEY ("aoi_region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."segment_issue" ADD CONSTRAINT "segment_issue_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."segment_issue" ADD CONSTRAINT "segment_issue_edge_group_id_edge_group_id_fk" FOREIGN KEY ("edge_group_id") REFERENCES "core"."edge_group"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "core"."usage_daily_edge" ADD CONSTRAINT "usage_daily_edge_edge_id_ped_edge_id_fk" FOREIGN KEY ("edge_id") REFERENCES "core"."ped_edge"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "ops"."audit_log" ADD CONSTRAINT "audit_log_actor_id_admin_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "core"."admin_user"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "ops"."ingest_run" ADD CONSTRAINT "ingest_run_data_source_id_data_source_id_fk" FOREIGN KEY ("data_source_id") REFERENCES "ops"."data_source"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "ops"."policy_version" ADD CONSTRAINT "policy_version_based_on_policy_version_version_fk" FOREIGN KEY ("based_on") REFERENCES "ops"."policy_version"("version") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "ops"."policy_version" ADD CONSTRAINT "policy_version_created_by_admin_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."admin_user"("id") ON DELETE restrict ON UPDATE no action;
CREATE INDEX "admin_session_user_id_ix" ON "core"."admin_session" USING btree ("user_id");
CREATE INDEX "admin_session_expires_at_ix" ON "core"."admin_session" USING btree ("expires_at");
CREATE INDEX "bus_route_route_no_ix" ON "core"."bus_route" USING btree ("route_no");
CREATE INDEX "bus_route_station_station_id_ix" ON "core"."bus_route_station" USING btree ("station_id");
CREATE INDEX "bus_station_geom_gix" ON "core"."bus_station" USING gist ("geom");
CREATE INDEX "bus_station_region_id_ix" ON "core"."bus_station" USING btree ("region_id");
CREATE INDEX "edge_attribute_evidence_edge_attr_ix" ON "core"."edge_attribute_evidence" USING btree ("edge_id","attribute");
CREATE INDEX "edge_attribute_evidence_valid_until_ix" ON "core"."edge_attribute_evidence" USING btree ("valid_until");
CREATE INDEX "edge_env_metric_metric_ix" ON "core"."edge_env_metric" USING btree ("metric");
CREATE INDEX "edge_group_geom_gix" ON "core"."edge_group" USING gist ("geom");
CREATE INDEX "edge_group_region_id_ix" ON "core"."edge_group" USING btree ("region_id");
CREATE INDEX "facility_geom_gix" ON "core"."facility" USING gist ("geom");
CREATE INDEX "facility_entrance_geom_gix" ON "core"."facility" USING gist ("entrance_geom");
CREATE INDEX "facility_region_type_ix" ON "core"."facility" USING btree ("region_id","type");
CREATE INDEX "field_survey_record_geom_gix" ON "core"."field_survey_record" USING gist ("geom");
CREATE INDEX "field_survey_record_end_geom_gix" ON "core"."field_survey_record" USING gist ("end_geom");
CREATE INDEX "field_survey_record_import_ix" ON "core"."field_survey_record" USING btree ("import_id");
CREATE INDEX "improvement_action_recheck_due_ix" ON "core"."improvement_action" USING btree ("recheck_due_at") WHERE recheck_at IS NULL;
CREATE INDEX "improvement_action_issue_id_ix" ON "core"."improvement_action" USING btree ("issue_id");
CREATE INDEX "inspection_issue_inspected_ix" ON "core"."inspection" USING btree ("issue_id","inspected_at");
CREATE INDEX "ped_edge_geom_gix" ON "core"."ped_edge" USING gist ("geom");
CREATE INDEX "ped_edge_source_ix" ON "core"."ped_edge" USING btree ("source");
CREATE INDEX "ped_edge_target_ix" ON "core"."ped_edge" USING btree ("target");
CREATE INDEX "ped_edge_edge_group_id_ix" ON "core"."ped_edge" USING btree ("edge_group_id");
CREATE INDEX "ped_edge_region_network_ix" ON "core"."ped_edge" USING btree ("region_id","network_version");
CREATE INDEX "ped_node_geom_gix" ON "core"."ped_node" USING gist ("geom");
CREATE INDEX "ped_node_osm_node_id_ix" ON "core"."ped_node" USING btree ("osm_node_id");
CREATE INDEX "ped_node_region_id_ix" ON "core"."ped_node" USING btree ("region_id");
CREATE UNIQUE INDEX "priority_snapshot_latest_uq" ON "core"."priority_snapshot" USING btree ("edge_group_id") WHERE is_latest;
CREATE INDEX "priority_snapshot_region_ix" ON "core"."priority_snapshot" USING btree ("region_id","computed_at");
CREATE INDEX "region_boundary_gix" ON "core"."region" USING gist ("boundary");
CREATE INDEX "report_geom_gix" ON "core"."report" USING gist ("geom");
CREATE INDEX "report_region_status_created_ix" ON "core"."report" USING btree ("region_id","status","created_at" DESC NULLS LAST);
CREATE INDEX "report_review_queue_ix" ON "core"."report" USING btree ("region_id","ai_status") WHERE ai_status IN ('UNCERTAIN', 'FAILED');
CREATE INDEX "report_issue_id_ix" ON "core"."report" USING btree ("issue_id");
CREATE INDEX "report_transition_report_at_ix" ON "core"."report_transition" USING btree ("report_id","at");
CREATE UNIQUE INDEX "segment_issue_open_uq" ON "core"."segment_issue" USING btree ("edge_group_id","category") WHERE status NOT IN ('RESOLVED', 'NOT_CONFIRMED');
CREATE INDEX "segment_issue_region_status_ix" ON "core"."segment_issue" USING btree ("region_id","status");
CREATE INDEX "usage_daily_edge_day_brin" ON "core"."usage_daily_edge" USING brin ("day");
CREATE INDEX "audit_log_at_brin" ON "ops"."audit_log" USING brin ("at");
CREATE INDEX "audit_log_target_ix" ON "ops"."audit_log" USING btree ("target_type","target_id");
CREATE INDEX "idempotency_key_created_at_ix" ON "ops"."idempotency_key" USING btree ("created_at");
CREATE UNIQUE INDEX "ingest_run_success_checksum_uq" ON "ops"."ingest_run" USING btree ("data_source_id","input_checksum") WHERE status = 'SUCCEEDED';
CREATE INDEX "ingest_run_source_started_ix" ON "ops"."ingest_run" USING btree ("data_source_id","started_at");
CREATE UNIQUE INDEX "policy_version_active_uq" ON "ops"."policy_version" USING btree ("is_active") WHERE is_active;

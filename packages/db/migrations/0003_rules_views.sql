ALTER TABLE "core"."priority_snapshot"
  ADD CONSTRAINT "priority_snapshot_policy_version_fk" FOREIGN KEY ("policy_version")
  REFERENCES "ops"."policy_version" ("version") ON DELETE RESTRICT;

CREATE FUNCTION "core"."enforce_same_region"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ref_id bigint := (to_jsonb(NEW) ->> TG_ARGV[0])::bigint;
  ref_region bigint;
BEGIN
  IF ref_id IS NULL THEN
    RETURN NEW;
  END IF;
  EXECUTE format('SELECT region_id FROM %s WHERE id = $1', TG_ARGV[1]) INTO ref_region USING ref_id;
  IF ref_region IS NOT NULL AND ref_region <> NEW.region_id THEN
    RAISE EXCEPTION 'region mismatch: %.% points to % in region %, row region is %',
      TG_TABLE_NAME, TG_ARGV[0], TG_ARGV[1], ref_region, NEW.region_id
      USING ERRCODE = 'check_violation',
            CONSTRAINT = TG_TABLE_NAME || '_' || TG_ARGV[0] || '_region_ck';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "report_issue_region_trg" BEFORE INSERT OR UPDATE OF "issue_id", "region_id" ON "core"."report"
  FOR EACH ROW EXECUTE FUNCTION "core"."enforce_same_region"('issue_id', 'core.segment_issue');

CREATE TRIGGER "report_edge_group_region_trg" BEFORE INSERT OR UPDATE OF "edge_group_id", "region_id" ON "core"."report"
  FOR EACH ROW EXECUTE FUNCTION "core"."enforce_same_region"('edge_group_id', 'core.edge_group');

CREATE TRIGGER "segment_issue_edge_group_region_trg" BEFORE INSERT OR UPDATE OF "edge_group_id", "region_id" ON "core"."segment_issue"
  FOR EACH ROW EXECUTE FUNCTION "core"."enforce_same_region"('edge_group_id', 'core.edge_group');

CREATE TRIGGER "priority_snapshot_edge_group_region_trg" BEFORE INSERT OR UPDATE OF "edge_group_id", "region_id" ON "core"."priority_snapshot"
  FOR EACH ROW EXECUTE FUNCTION "core"."enforce_same_region"('edge_group_id', 'core.edge_group');

CREATE TRIGGER "ped_edge_edge_group_region_trg" BEFORE INSERT OR UPDATE OF "edge_group_id", "region_id" ON "core"."ped_edge"
  FOR EACH ROW EXECUTE FUNCTION "core"."enforce_same_region"('edge_group_id', 'core.edge_group');

CREATE TRIGGER "ped_edge_source_region_trg" BEFORE INSERT OR UPDATE OF "source", "region_id" ON "core"."ped_edge"
  FOR EACH ROW EXECUTE FUNCTION "core"."enforce_same_region"('source', 'core.ped_node');

CREATE TRIGGER "ped_edge_target_region_trg" BEFORE INSERT OR UPDATE OF "target", "region_id" ON "core"."ped_edge"
  FOR EACH ROW EXECUTE FUNCTION "core"."enforce_same_region"('target', 'core.ped_node');

CREATE TRIGGER "field_survey_record_edge_region_trg" BEFORE INSERT OR UPDATE OF "matched_edge_id", "region_id" ON "core"."field_survey_record"
  FOR EACH ROW EXECUTE FUNCTION "core"."enforce_same_region"('matched_edge_id', 'core.ped_edge');

CREATE FUNCTION "core"."require_report_photo"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  rid bigint;
BEGIN
  IF TG_TABLE_NAME = 'report' THEN
    rid := NEW.id;
  ELSE
    rid := OLD.report_id;
  END IF;
  IF EXISTS (SELECT 1 FROM "core"."report" WHERE id = rid)
     AND NOT EXISTS (SELECT 1 FROM "core"."report_photo" WHERE report_id = rid) THEN
    RAISE EXCEPTION 'report % has no photo: a report needs exactly one photo', rid
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_photo_required';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER "report_photo_required_trg" AFTER INSERT ON "core"."report"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "core"."require_report_photo"();

CREATE CONSTRAINT TRIGGER "report_photo_kept_trg" AFTER DELETE OR UPDATE OF "report_id" ON "core"."report_photo"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "core"."require_report_photo"();

CREATE FUNCTION "core"."evidence_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.superseded_by IS NULL
     AND NEW.superseded_by IS NOT NULL
     AND (to_jsonb(NEW) - 'superseded_by') = (to_jsonb(OLD) - 'superseded_by')
     AND EXISTS (
       SELECT 1 FROM "core"."edge_attribute_evidence" n
       WHERE n.id = NEW.superseded_by AND n.edge_id = OLD.edge_id AND n.attribute = OLD.attribute
     ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'edge_attribute_evidence is append-only: insert a new row and set superseded_by on the old row'
    USING ERRCODE = 'restrict_violation', CONSTRAINT = 'edge_attribute_evidence_append_only';
END
$$;

CREATE TRIGGER "edge_attribute_evidence_append_only_trg" BEFORE UPDATE ON "core"."edge_attribute_evidence"
  FOR EACH ROW EXECUTE FUNCTION "core"."evidence_append_only"();

CREATE FUNCTION "core"."evidence_no_direct_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 OR NOT EXISTS (SELECT 1 FROM "core"."ped_edge" WHERE id = OLD.edge_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'edge_attribute_evidence rows are not deleted directly (append-only)'
    USING ERRCODE = 'restrict_violation', CONSTRAINT = 'edge_attribute_evidence_append_only';
END
$$;

CREATE TRIGGER "edge_attribute_evidence_no_delete_trg" BEFORE DELETE ON "core"."edge_attribute_evidence"
  FOR EACH ROW EXECUTE FUNCTION "core"."evidence_no_direct_delete"();

CREATE FUNCTION "ops"."policy_version_immutable"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'is_active') = (to_jsonb(OLD) - 'is_active') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'policy_version is immutable: create a new version instead (only is_active may change)'
    USING ERRCODE = 'restrict_violation', CONSTRAINT = 'policy_version_immutable';
END
$$;

CREATE TRIGGER "policy_version_immutable_trg" BEFORE UPDATE OR DELETE ON "ops"."policy_version"
  FOR EACH ROW EXECUTE FUNCTION "ops"."policy_version_immutable"();

CREATE FUNCTION "ops"."audit_log_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only'
    USING ERRCODE = 'restrict_violation', CONSTRAINT = 'audit_log_append_only';
END
$$;

CREATE TRIGGER "audit_log_append_only_trg" BEFORE UPDATE OR DELETE ON "ops"."audit_log"
  FOR EACH ROW EXECUTE FUNCTION "ops"."audit_log_append_only"();

CREATE TRIGGER "audit_log_no_truncate_trg" BEFORE TRUNCATE ON "ops"."audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION "ops"."audit_log_append_only"();

ALTER TABLE "core"."satellite_scene"
  ADD CONSTRAINT "satellite_scene_active_version_excl"
  EXCLUDE USING gist ("collection" WITH =, "aoi_region_id" WITH =, "processing_version" WITH <>)
  WHERE ("tiles_active");

CREATE VIEW "core"."v_edge_attribute_current" AS
SELECT DISTINCT ON (e.edge_id, e.attribute)
  e.id AS evidence_id,
  e.edge_id,
  e.attribute,
  e.value_num,
  e.value_text,
  CASE WHEN e.valid_until IS NOT NULL AND e.valid_until < CURRENT_DATE THEN 'UNKNOWN' ELSE e.status END AS effective_status,
  CASE WHEN e.valid_until IS NOT NULL AND e.valid_until < CURRENT_DATE THEN 'EXPIRED' END AS unknown_reason,
  e.status AS stored_status,
  e.source_type,
  e.verified_at,
  e.observed_at,
  e.valid_until,
  e.confidence
FROM "core"."edge_attribute_evidence" e
WHERE e.superseded_by IS NULL
ORDER BY e.edge_id, e.attribute,
  (CASE WHEN e.status = 'CONFIRMED_VIOLATION' AND (e.valid_until IS NULL OR e.valid_until >= CURRENT_DATE) THEN 0 ELSE 1 END),
  (CASE WHEN e.valid_until IS NOT NULL AND e.valid_until < CURRENT_DATE THEN 1 ELSE 0 END),
  array_position(ARRAY['INSPECTION', 'FIELD_SURVEY', 'VERIFIED_REPORT', 'PUBLIC_DATA', 'OSM'], e.source_type),
  COALESCE(e.verified_at, e.observed_at) DESC,
  e.id DESC;

CREATE MATERIALIZED VIEW "core"."mv_edge_constraint_flags" AS
WITH policy AS (
  SELECT
    pv.version AS policy_version,
    (pv."values" ->> 'max_abs_slope_pct')::double precision AS max_abs_slope_pct,
    (pv."values" ->> 'max_kerb_cm')::double precision AS max_kerb_cm,
    (pv."values" ->> 'min_width_m')::double precision AS min_width_m
  FROM "ops"."policy_version" pv
  WHERE pv.is_active
),
flagged AS (
  SELECT
    e.edge_id,
    e.attribute,
    CASE
      WHEN e.attribute = 'SLOPE' AND e.value_num IS NOT NULL AND p.max_abs_slope_pct IS NOT NULL
        THEN abs(e.value_num) > p.max_abs_slope_pct
      WHEN e.attribute = 'KERB' AND e.value_num IS NOT NULL AND p.max_kerb_cm IS NOT NULL
        THEN e.value_num > p.max_kerb_cm
      WHEN e.attribute = 'WIDTH' AND e.value_num IS NOT NULL AND p.min_width_m IS NOT NULL
        THEN e.value_num < p.min_width_m
      ELSE e.status = 'CONFIRMED_VIOLATION'
    END AS violates
  FROM "core"."edge_attribute_evidence" e
  LEFT JOIN policy p ON true
  WHERE e.superseded_by IS NULL
    AND (e.valid_until IS NULL OR e.valid_until >= CURRENT_DATE)
    AND e.source_type <> 'SATELLITE_DERIVED'
)
SELECT
  pe.id AS edge_id,
  COALESCE(bool_or(f.violates) FILTER (WHERE f.attribute = 'PASSABLE'), false) AS passable_violation,
  COALESCE(bool_or(f.violates) FILTER (WHERE f.attribute = 'STAIRS'), false) AS stairs_violation,
  COALESCE(bool_or(f.violates) FILTER (WHERE f.attribute = 'SLOPE'), false) AS slope_violation,
  COALESCE(bool_or(f.violates) FILTER (WHERE f.attribute = 'KERB'), false) AS kerb_violation,
  COALESCE(bool_or(f.violates) FILTER (WHERE f.attribute = 'WIDTH'), false) AS width_violation,
  COALESCE(bool_or(f.violates) FILTER (WHERE f.attribute = 'DISCONTINUITY'), false) AS discontinuity_violation,
  COALESCE(bool_or(f.violates) FILTER (WHERE f.attribute = 'CONSTRUCTION'), false) AS construction_violation,
  (SELECT policy_version FROM policy) AS policy_version,
  now() AS refreshed_at
FROM "core"."ped_edge" pe
LEFT JOIN flagged f ON f.edge_id = pe.id
GROUP BY pe.id;

CREATE UNIQUE INDEX "mv_edge_constraint_flags_edge_id_uq" ON "core"."mv_edge_constraint_flags" ("edge_id");

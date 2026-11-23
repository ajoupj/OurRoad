INSERT INTO "ops"."policy_version" ("version", "values", "reason", "is_active")
SELECT '2026-11-14.1', '{"flags":{"require_verified_base":true,"env_ranking_enabled":false},"thresholds":{"steep_slope_violation_abs_pct":5.56,"kerb_violation_cm":2,"width_violation_m":1.2},"location":{"uncertain_accuracy_m":25,"jump_m":30,"jump_window_s":3,"recover_good_fixes":2,"offroute_distance_m":25,"offroute_accuracy_m":15,"offroute_fixes":2,"map_low_accuracy_m":50},"lead_distances":{"voice":{"TURN":[80,30,10],"SLIGHT":[50,15],"CROSSING":[120,40,10],"ELEVATOR":[50,15],"ARRIVE":[50,15]},"default":{"TURN":[50,15],"SLIGHT":[30],"CROSSING":[120,20],"ELEVATOR":[50],"ARRIVE":[30]}},"walking_speed_mps":1.0,"text_scale":{"multipliers":{"DEFAULT":1.0,"LARGE":1.2,"XLARGE":1.4},"effective_max":{"body":3.0,"heading":2.6,"compact":2.4}},"report":{"location_confirm_accuracy_m":20,"result_poll_interval_s":2,"result_poll_max_s":20,"note_max_chars":300},"facilities":{"radius_m":100},"transit":{"poll_after_s":15,"approach_remaining_stops":1,"approach_predict_min":2},"disclaimer_keys":["disclaimer.verified_only","disclaimer.location_error","disclaimer.env_reference","disclaimer.no_realtime_obstacle","disclaimer.no_door_position"],"min_app_version":"0.1.0","server":{"ai_confidence_min":0.7}}'::jsonb,
       '초기 기본값(제안값) — 지자체 확인 뒤 새 버전',
       NOT EXISTS (SELECT 1 FROM "ops"."policy_version" WHERE "is_active")
WHERE NOT EXISTS (SELECT 1 FROM "ops"."policy_version" WHERE "version" = '2026-11-14.1');

DROP MATERIALIZED VIEW "core"."mv_edge_constraint_flags";

CREATE MATERIALIZED VIEW "core"."mv_edge_constraint_flags" AS
WITH policy AS (
  SELECT
    pv.version AS policy_version,
    (pv."values" -> 'thresholds' ->> 'steep_slope_violation_abs_pct')::double precision AS max_abs_slope_pct,
    (pv."values" -> 'thresholds' ->> 'kerb_violation_cm')::double precision AS max_kerb_cm,
    (pv."values" -> 'thresholds' ->> 'width_violation_m')::double precision AS min_width_m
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

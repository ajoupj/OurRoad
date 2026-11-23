ALTER TABLE "core"."field_survey_record" ADD COLUMN "point_kind" text;
ALTER TABLE "core"."field_survey_record" ADD COLUMN "cross_slope_pct" real;
ALTER TABLE "core"."field_survey_record" ADD COLUMN "discontinuity" boolean;
ALTER TABLE "core"."field_survey_record" ADD COLUMN "construction_until" date;
ALTER TABLE "core"."field_survey_record" ADD COLUMN "row_sha" text;
CREATE INDEX "field_survey_record_region_record_ix" ON "core"."field_survey_record" USING btree ("region_id","record_id");
ALTER TABLE "core"."field_survey_record" ADD CONSTRAINT "field_survey_record_point_kind_ck" CHECK ("point_kind" IS NULL OR "point_kind" IN ('SEGMENT', 'CROSSING', 'KERB', 'STAIRS', 'BUS_STOP'));
ALTER TABLE "core"."field_survey_record" ADD CONSTRAINT "field_survey_record_cross_slope_pct_ck" CHECK ("cross_slope_pct" IS NULL OR "cross_slope_pct" BETWEEN -15 AND 15);

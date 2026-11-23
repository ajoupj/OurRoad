CREATE TABLE "core"."reference_area" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."reference_area_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"region_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"source_ref" text NOT NULL,
	"name" text NOT NULL,
	"geom" geometry(MultiPolygon,4326) NOT NULL,
	"stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"observed_at" date NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reference_area_region_ref_uq" UNIQUE("region_id","source_ref"),
	CONSTRAINT "reference_area_kind_ck" CHECK ("kind" IN ('ACCIDENT_ELDERLY', 'ACCIDENT_CHILD', 'ZONE_ELDERLY', 'ZONE_DISABLED', 'ZONE_CHILD'))
);
--> statement-breakpoint
ALTER TABLE "core"."reference_area" ADD CONSTRAINT "reference_area_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reference_area_geom_gix" ON "core"."reference_area" USING gist ("geom");
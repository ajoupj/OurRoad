CREATE TABLE "core"."station_guide" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."station_guide_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"public_id" text NOT NULL,
	"region_id" bigint NOT NULL,
	"station_key" text NOT NULL,
	"name" text NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"geom" geometry(Point,4326) NOT NULL,
	"elevators" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"transfers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"observed_at" date NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "station_guide_public_id_uq" UNIQUE("public_id"),
	CONSTRAINT "station_guide_region_key_uq" UNIQUE("region_id","station_key"),
	CONSTRAINT "station_guide_public_id_ck" CHECK ("public_id" ~ '^st_[0-9A-HJKMNP-TV-Z]{26}$')
);
--> statement-breakpoint
ALTER TABLE "core"."station_guide" ADD CONSTRAINT "station_guide_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."region"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "station_guide_geom_gix" ON "core"."station_guide" USING gist ("geom");
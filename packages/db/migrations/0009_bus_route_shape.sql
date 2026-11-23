CREATE TABLE "core"."bus_route_shape" (
	"route_id" text PRIMARY KEY NOT NULL,
	"geom" geometry(LineString,4326) NOT NULL,
	"point_count" integer NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bus_route_shape_points_ck" CHECK ("point_count" >= 2)
);

ALTER TABLE "core"."bus_route_shape" ADD CONSTRAINT "bus_route_shape_route_id_bus_route_route_id_fk" FOREIGN KEY ("route_id") REFERENCES "core"."bus_route"("route_id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "bus_route_shape_geom_gix" ON "core"."bus_route_shape" USING gist ("geom");

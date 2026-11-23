CREATE TABLE "ops"."segment_passed_daily" (
	"edge_group_id" bigint NOT NULL,
	"day" date NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "segment_passed_daily_pk" PRIMARY KEY("edge_group_id","day"),
	CONSTRAINT "segment_passed_daily_count_ck" CHECK ("count" > 0)
);
--> statement-breakpoint
ALTER TABLE "ops"."segment_passed_daily" ADD CONSTRAINT "segment_passed_daily_edge_group_id_edge_group_id_fk" FOREIGN KEY ("edge_group_id") REFERENCES "core"."edge_group"("id") ON DELETE cascade ON UPDATE no action;
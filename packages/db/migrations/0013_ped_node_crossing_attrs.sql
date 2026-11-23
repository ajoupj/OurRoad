ALTER TABLE "core"."ped_node" ADD COLUMN "tactile_paving" boolean;--> statement-breakpoint
ALTER TABLE "core"."ped_node" ADD COLUMN "raised_crossing" boolean;--> statement-breakpoint
ALTER TABLE "core"."ped_node" ADD COLUMN "traffic_island" boolean;--> statement-breakpoint
ALTER TABLE "core"."ped_node" ADD COLUMN "remaining_time_display" boolean;--> statement-breakpoint
ALTER TABLE "core"."ped_node" ADD COLUMN "push_button_signal" boolean;--> statement-breakpoint
ALTER TABLE "core"."ped_node" ADD COLUMN "crossing_source" text;--> statement-breakpoint
ALTER TABLE "core"."ped_node" ADD COLUMN "crossing_data_date" date;--> statement-breakpoint
ALTER TABLE "core"."ped_node" ADD COLUMN "signal_source" text;--> statement-breakpoint
ALTER TABLE "core"."ped_node" ADD COLUMN "signal_data_date" date;
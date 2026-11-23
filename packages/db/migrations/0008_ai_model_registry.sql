CREATE TABLE "ops"."ai_model" (
	"model_id" text PRIMARY KEY NOT NULL,
	"task" text NOT NULL,
	"version" text NOT NULL,
	"catalog_status" text NOT NULL,
	"operator_paused" boolean DEFAULT false NOT NULL,
	"sha256" text NOT NULL,
	"bytes" integer NOT NULL,
	"min_confidence" real,
	"license" text NOT NULL,
	"scope" text NOT NULL,
	"inactive_reason" text,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_model_status_ck" CHECK ("catalog_status" IN ('ACTIVE','DISABLED')),
	CONSTRAINT "ai_model_task_ck" CHECK ("task" IN ('detection','recognition','segmentation')),
	CONSTRAINT "ai_model_sha256_ck" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "ai_model_bytes_ck" CHECK ("bytes" > 0),
	CONSTRAINT "ai_model_min_conf_ck" CHECK ("min_confidence" IS NULL OR ("min_confidence" >= 0 AND "min_confidence" <= 1))
);

ALTER TABLE "core"."report" ADD COLUMN "device_ai_hint" jsonb;

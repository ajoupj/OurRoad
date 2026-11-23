CREATE TABLE "ops"."transit_call_daily" (
	"day" date PRIMARY KEY NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"alerted_at" timestamp with time zone,
	CONSTRAINT "transit_call_daily_calls_ck" CHECK ("calls" >= 0)
);

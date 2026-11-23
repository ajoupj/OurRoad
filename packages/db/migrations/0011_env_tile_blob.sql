CREATE TABLE "ops"."blob_object" (
	"bucket" text NOT NULL,
	"key" text NOT NULL,
	"body" "bytea" NOT NULL,
	"content_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blob_object_pk" PRIMARY KEY("bucket","key"),
	CONSTRAINT "blob_object_key_ck" CHECK ("key" ~ '^env/[A-Z]{2,8}/[A-Za-z0-9._-]{1,64}/[0-9]{1,2}/[0-9]{1,7}/[0-9]{1,7}[.]png$'),
	CONSTRAINT "blob_object_size_ck" CHECK (octet_length("body") <= 1048576)
);

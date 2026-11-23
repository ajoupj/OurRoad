CREATE TABLE "core"."admin_invite" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."admin_invite_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" bigint NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"totp_secret_enc" "bytea",
	"created_by" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "admin_invite_token_hash_uq" UNIQUE("token_hash")
);

ALTER TABLE "core"."admin_invite" ADD CONSTRAINT "admin_invite_user_id_admin_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "core"."admin_user"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "core"."admin_invite" ADD CONSTRAINT "admin_invite_created_by_admin_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."admin_user"("id") ON DELETE restrict ON UPDATE no action;
CREATE INDEX "admin_invite_user_id_ix" ON "core"."admin_invite" USING btree ("user_id");

CREATE TABLE "trakt_connections" (
	"source_id" integer PRIMARY KEY NOT NULL,
	"access_nonce" "bytea" NOT NULL,
	"access_ciphertext" "bytea" NOT NULL,
	"access_auth_tag" "bytea" NOT NULL,
	"refresh_nonce" "bytea" NOT NULL,
	"refresh_ciphertext" "bytea" NOT NULL,
	"refresh_auth_tag" "bytea" NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"history_read_to" timestamp (3) with time zone,
	"whole_read_at" timestamp (3) with time zone,
	"sign_in_again_since" timestamp (3) with time zone,
	CONSTRAINT "trakt_connections_encrypted" CHECK (octet_length("trakt_connections"."access_nonce") = 12 and octet_length("trakt_connections"."access_auth_tag") = 16 and octet_length("trakt_connections"."access_ciphertext") > 0
        and octet_length("trakt_connections"."refresh_nonce") = 12 and octet_length("trakt_connections"."refresh_auth_tag") = 16 and octet_length("trakt_connections"."refresh_ciphertext") > 0)
);
--> statement-breakpoint
ALTER TABLE "trakt_connections" ADD CONSTRAINT "trakt_connections_source_id_outside_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."outside_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "outside_sources_trakt_unique" ON "outside_sources" USING btree ("viewer_id") WHERE "outside_sources"."kind" = 'trakt';
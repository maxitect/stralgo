CREATE TABLE "stremio_connection" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"nonce" "bytea" NOT NULL,
	"ciphertext" "bytea" NOT NULL,
	"auth_tag" "bytea" NOT NULL,
	"connected_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stremio_connection_one_row" CHECK ("stremio_connection"."id" = 1),
	CONSTRAINT "stremio_connection_encrypted" CHECK (octet_length("stremio_connection"."nonce") = 12 and octet_length("stremio_connection"."auth_tag") = 16 and octet_length("stremio_connection"."ciphertext") > 0)
);

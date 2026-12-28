CREATE TABLE "tvs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "tvs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"address" "inet" NOT NULL,
	"certificate" text,
	"nonce" "bytea" NOT NULL,
	"ciphertext" "bytea" NOT NULL,
	"auth_tag" "bytea" NOT NULL,
	"wired_mac" "macaddr",
	"wifi_mac" "macaddr",
	"opens_titles" boolean,
	"paired_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tvs_address_unique" UNIQUE("address"),
	CONSTRAINT "tvs_name" CHECK (length("tvs"."name") between 1 and 60),
	CONSTRAINT "tvs_private_address" CHECK (family("tvs"."address") = 4 and masklen("tvs"."address") = 32 and ("tvs"."address" << '10.0.0.0/8' or "tvs"."address" << '172.16.0.0/12' or "tvs"."address" << '192.168.0.0/16')),
	CONSTRAINT "tvs_certificate" CHECK ("tvs"."certificate" ~ '^([0-9A-F]{2}:){31}[0-9A-F]{2}$'),
	CONSTRAINT "tvs_encrypted" CHECK (octet_length("tvs"."nonce") = 12 and octet_length("tvs"."auth_tag") = 16 and octet_length("tvs"."ciphertext") > 0)
);

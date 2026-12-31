CREATE TABLE "keyword_tastes" (
	"viewer_id" integer NOT NULL,
	"keyword_id" integer NOT NULL,
	"answer" "taste" NOT NULL,
	"answered_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp (3) with time zone,
	"given_by" text,
	CONSTRAINT "keyword_tastes_viewer_id_keyword_id_pk" PRIMARY KEY("viewer_id","keyword_id"),
	CONSTRAINT "keyword_tastes_confirmed_check" CHECK ("keyword_tastes"."confirmed_at" >= "keyword_tastes"."answered_at")
);
--> statement-breakpoint
CREATE TABLE "taste_offers" (
	"viewer_id" integer NOT NULL,
	"offered_on" date NOT NULL,
	"concept" text,
	"keyword_id" integer,
	"rate_at" timestamp (3) with time zone,
	"tastes_at" timestamp (3) with time zone,
	"kept_at" timestamp (3) with time zone,
	CONSTRAINT "taste_offers_viewer_id_offered_on_pk" PRIMARY KEY("viewer_id","offered_on"),
	CONSTRAINT "taste_offers_subject" CHECK (num_nonnulls("taste_offers"."concept", "taste_offers"."keyword_id") = 1),
	CONSTRAINT "taste_offers_concept_slug" CHECK ("taste_offers"."concept" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
ALTER TABLE "keyword_tastes" ADD CONSTRAINT "keyword_tastes_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyword_tastes" ADD CONSTRAINT "keyword_tastes_keyword_id_keywords_id_fk" FOREIGN KEY ("keyword_id") REFERENCES "public"."keywords"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyword_tastes" ADD CONSTRAINT "keyword_tastes_given_by_users_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taste_offers" ADD CONSTRAINT "taste_offers_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taste_offers" ADD CONSTRAINT "taste_offers_keyword_id_keywords_id_fk" FOREIGN KEY ("keyword_id") REFERENCES "public"."keywords"("id") ON DELETE no action ON UPDATE no action;
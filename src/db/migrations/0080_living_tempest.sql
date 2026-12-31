CREATE TYPE "public"."taste_offer_kind" AS ENUM('refused', 'doubted');--> statement-breakpoint
CREATE TABLE "never_candidates" (
	"viewer_id" integer NOT NULL,
	"title_id" text NOT NULL,
	CONSTRAINT "never_candidates_viewer_id_title_id_pk" PRIMARY KEY("viewer_id","title_id")
);
--> statement-breakpoint
CREATE TABLE "never_checks" (
	"viewer_id" integer NOT NULL,
	"title_id" text NOT NULL,
	"concept" text,
	"keyword_id" integer,
	"company_id" integer,
	"network_id" integer,
	"person_id" integer,
	"checked_at" timestamp (3) with time zone NOT NULL,
	"still_at" timestamp (3) with time zone,
	CONSTRAINT "never_checks_viewer_id_title_id_pk" PRIMARY KEY("viewer_id","title_id"),
	CONSTRAINT "never_checks_subject" CHECK (num_nonnulls("never_checks"."concept", "never_checks"."keyword_id", "never_checks"."company_id", "never_checks"."network_id", "never_checks"."person_id") = 1),
	CONSTRAINT "never_checks_concept_slug" CHECK ("never_checks"."concept" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "never_checks_still_check" CHECK ("never_checks"."still_at" >= "never_checks"."checked_at")
);
--> statement-breakpoint
ALTER TABLE "taste_offers" DROP CONSTRAINT "taste_offers_subject";--> statement-breakpoint
ALTER TABLE "taste_offers" ADD COLUMN "kind" "taste_offer_kind" DEFAULT 'refused' NOT NULL;--> statement-breakpoint
ALTER TABLE "taste_offers" ADD COLUMN "company_id" integer;--> statement-breakpoint
ALTER TABLE "taste_offers" ADD COLUMN "network_id" integer;--> statement-breakpoint
ALTER TABLE "taste_offers" ADD COLUMN "person_id" integer;--> statement-breakpoint
ALTER TABLE "never_candidates" ADD CONSTRAINT "never_candidates_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "never_candidates" ADD CONSTRAINT "never_candidates_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "never_checks" ADD CONSTRAINT "never_checks_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "never_checks" ADD CONSTRAINT "never_checks_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "never_checks" ADD CONSTRAINT "never_checks_keyword_id_keywords_id_fk" FOREIGN KEY ("keyword_id") REFERENCES "public"."keywords"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "never_checks" ADD CONSTRAINT "never_checks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "never_checks" ADD CONSTRAINT "never_checks_network_id_networks_id_fk" FOREIGN KEY ("network_id") REFERENCES "public"."networks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "never_checks" ADD CONSTRAINT "never_checks_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taste_offers" ADD CONSTRAINT "taste_offers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taste_offers" ADD CONSTRAINT "taste_offers_network_id_networks_id_fk" FOREIGN KEY ("network_id") REFERENCES "public"."networks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taste_offers" ADD CONSTRAINT "taste_offers_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taste_offers" ADD CONSTRAINT "taste_offers_subject" CHECK (num_nonnulls("taste_offers"."concept", "taste_offers"."keyword_id", "taste_offers"."company_id", "taste_offers"."network_id", "taste_offers"."person_id") = 1);
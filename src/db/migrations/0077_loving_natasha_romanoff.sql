ALTER TYPE "public"."verdict" ADD VALUE 'seen';--> statement-breakpoint
CREATE TABLE "seen_ratings" (
	"title_id" text NOT NULL,
	"viewer_id" integer NOT NULL,
	"said_at" timestamp (3) with time zone NOT NULL,
	"previous_opinion" "opinion",
	"previous_created_at" timestamp (3) with time zone,
	"previous_updated_at" timestamp (3) with time zone,
	"previous_confirmed_at" timestamp (3) with time zone,
	"previous_given_by" text,
	CONSTRAINT "seen_ratings_title_id_viewer_id_pk" PRIMARY KEY("title_id","viewer_id"),
	CONSTRAINT "seen_ratings_previous_check" CHECK (("seen_ratings"."previous_opinion" is null) = ("seen_ratings"."previous_created_at" is null) and ("seen_ratings"."previous_opinion" is null) = ("seen_ratings"."previous_updated_at" is null))
);
--> statement-breakpoint
ALTER TABLE "seen_ratings" ADD CONSTRAINT "seen_ratings_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seen_ratings" ADD CONSTRAINT "seen_ratings_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seen_ratings" ADD CONSTRAINT "seen_ratings_previous_given_by_users_id_fk" FOREIGN KEY ("previous_given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
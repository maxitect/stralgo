CREATE TYPE "public"."outside_kind" AS ENUM('imdb_file', 'netflix_file', 'letterboxd_file', 'letterboxd_feed', 'trakt');--> statement-breakpoint
CREATE TYPE "public"."outside_outcome" AS ENUM('waiting', 'matched', 'unmatched');--> statement-breakpoint
ALTER TYPE "public"."title_source" ADD VALUE 'outside';--> statement-breakpoint
CREATE TABLE "outside_items" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "outside_items_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"source_id" integer NOT NULL,
	"name" text NOT NULL,
	"year" integer,
	"type" "title_type",
	"imdb_id" text,
	"tmdb_id" integer,
	"title_id" text,
	"outcome" "outside_outcome" DEFAULT 'waiting' NOT NULL,
	CONSTRAINT "outside_items_matched_check" CHECK (("outside_items"."outcome" = 'matched') = ("outside_items"."title_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "outside_marks" (
	"item_id" integer PRIMARY KEY NOT NULL,
	"applied_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outside_plays" (
	"item_id" integer NOT NULL,
	"season" integer,
	"episode" integer,
	"watched_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "outside_plays_unique" UNIQUE NULLS NOT DISTINCT("item_id","season","episode","watched_at"),
	CONSTRAINT "outside_plays_episode_check" CHECK (("outside_plays"."season" is null) = ("outside_plays"."episode" is null))
);
--> statement-breakpoint
CREATE TABLE "outside_ratings" (
	"item_id" integer PRIMARY KEY NOT NULL,
	"rating" integer NOT NULL,
	"rated_at" timestamp (3) with time zone NOT NULL,
	"applied_at" timestamp (3) with time zone,
	CONSTRAINT "outside_ratings_rating_check" CHECK ("outside_ratings"."rating" between 1 and 10)
);
--> statement-breakpoint
CREATE TABLE "outside_sources" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "outside_sources_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" "outside_kind" NOT NULL,
	"viewer_id" integer NOT NULL,
	"name" text NOT NULL,
	"ratings" boolean DEFAULT true NOT NULL,
	"added_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"added_by" text,
	"read_at" timestamp (3) with time zone
);
--> statement-breakpoint
ALTER TABLE "external_watches" ADD COLUMN "outside_source_id" integer;--> statement-breakpoint
ALTER TABLE "outside_items" ADD CONSTRAINT "outside_items_source_id_outside_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."outside_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outside_items" ADD CONSTRAINT "outside_items_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outside_marks" ADD CONSTRAINT "outside_marks_item_id_outside_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."outside_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outside_plays" ADD CONSTRAINT "outside_plays_item_id_outside_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."outside_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outside_ratings" ADD CONSTRAINT "outside_ratings_item_id_outside_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."outside_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outside_sources" ADD CONSTRAINT "outside_sources_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outside_sources" ADD CONSTRAINT "outside_sources_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "outside_items_imdb_unique" ON "outside_items" USING btree ("source_id","imdb_id") WHERE "outside_items"."imdb_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "outside_items_tmdb_unique" ON "outside_items" USING btree ("source_id","tmdb_id","type") WHERE "outside_items"."imdb_id" is null and "outside_items"."tmdb_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "outside_items_name_unique" ON "outside_items" USING btree ("source_id","name",coalesce("year", 0),("type" is null),coalesce("type", 'movie'::title_type)) WHERE "outside_items"."imdb_id" is null and "outside_items"."tmdb_id" is null;--> statement-breakpoint
ALTER TABLE "external_watches" ADD CONSTRAINT "external_watches_outside_source_id_outside_sources_id_fk" FOREIGN KEY ("outside_source_id") REFERENCES "public"."outside_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_watches" ADD CONSTRAINT "external_watches_source_check" CHECK ("external_watches"."outside_source_id" is null or not "external_watches"."from_dismiss");
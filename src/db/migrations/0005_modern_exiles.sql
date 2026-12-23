CREATE TYPE "public"."audience_source" AS ENUM('guess', 'auto', 'manual');--> statement-breakpoint
CREATE TABLE "external_watches" (
	"title_id" text NOT NULL,
	"viewer_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_watches_title_id_viewer_id_pk" PRIMARY KEY("title_id","viewer_id")
);
--> statement-breakpoint
CREATE TABLE "title_audiences" (
	"title_id" text NOT NULL,
	"viewer_id" integer NOT NULL,
	"source" "audience_source" NOT NULL,
	"confidence" double precision,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "title_audiences_title_id_viewer_id_pk" PRIMARY KEY("title_id","viewer_id")
);
--> statement-breakpoint
ALTER TABLE "external_watches" ADD CONSTRAINT "external_watches_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_watches" ADD CONSTRAINT "external_watches_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_audiences" ADD CONSTRAINT "title_audiences_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_audiences" ADD CONSTRAINT "title_audiences_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;
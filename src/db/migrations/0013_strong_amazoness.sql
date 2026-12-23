CREATE TYPE "public"."opinion" AS ENUM('favourite', 'liked', 'disliked', 'interested', 'not_interested', 'skip');--> statement-breakpoint
CREATE TABLE "title_opinions" (
	"title_id" text NOT NULL,
	"viewer_id" integer NOT NULL,
	"opinion" "opinion" NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "title_opinions_title_id_viewer_id_pk" PRIMARY KEY("title_id","viewer_id")
);
--> statement-breakpoint
ALTER TABLE "title_opinions" ADD CONSTRAINT "title_opinions_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_opinions" ADD CONSTRAINT "title_opinions_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "title_opinions_viewer_id_index" ON "title_opinions" USING btree ("viewer_id");
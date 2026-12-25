CREATE TYPE "public"."verdict" AS ENUM('yes', 'maybe', 'no', 'unknown');--> statement-breakpoint
CREATE TABLE "verdicts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "verdicts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"viewer_id" integer NOT NULL,
	"title_id" text NOT NULL,
	"run_id" integer,
	"run_at" timestamp (3) with time zone DEFAULT NULL NOT NULL,
	"row_id" text DEFAULT NULL NOT NULL,
	"verdict" "verdict",
	"answered_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "verdicts_viewer_id_title_id_run_at_answered_at_unique" UNIQUE("viewer_id","title_id","run_at","answered_at")
);
--> statement-breakpoint
ALTER TABLE "verdicts" ADD CONSTRAINT "verdicts_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verdicts" ADD CONSTRAINT "verdicts_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verdicts" ADD CONSTRAINT "verdicts_run_item_fk" FOREIGN KEY ("run_id","title_id") REFERENCES "public"."recommendation_items"("run_id","title_id") ON DELETE no action ON UPDATE no action;
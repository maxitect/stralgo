CREATE TYPE "public"."curator_status" AS ENUM('succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."pick_outcome" AS ENUM('valid', 'unresolved', 'engaged', 'repeated', 'dismissed', 'duplicate');--> statement-breakpoint
CREATE TABLE "curator_pick_sources" (
	"run_id" integer NOT NULL,
	"position" integer NOT NULL,
	"url" text NOT NULL,
	CONSTRAINT "curator_pick_sources_run_id_position_url_pk" PRIMARY KEY("run_id","position","url")
);
--> statement-breakpoint
CREATE TABLE "curator_picks" (
	"run_id" integer NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"year" integer NOT NULL,
	"type" "title_type" NOT NULL,
	"viewer_id" integer,
	"reason" text NOT NULL,
	"title_id" text,
	"outcome" "pick_outcome" NOT NULL,
	CONSTRAINT "curator_picks_run_id_position_pk" PRIMARY KEY("run_id","position"),
	CONSTRAINT "curator_picks_position_check" CHECK ("curator_picks"."position" > 0),
	CONSTRAINT "curator_picks_unresolved_check" CHECK ("curator_picks"."outcome" <> 'unresolved' or "curator_picks"."title_id" is null)
);
--> statement-breakpoint
CREATE TABLE "curator_runs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "curator_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"status" "curator_status" NOT NULL,
	"failure_reason" text,
	"raw" text NOT NULL,
	CONSTRAINT "curator_runs_failure_reason_check" CHECK (("curator_runs"."status" = 'failed') = ("curator_runs"."failure_reason" is not null)),
	CONSTRAINT "curator_runs_failure_reason_text_check" CHECK ("curator_runs"."failure_reason" <> ''),
	CONSTRAINT "curator_runs_finished_at_check" CHECK ("curator_runs"."finished_at" >= "curator_runs"."started_at")
);
--> statement-breakpoint
ALTER TABLE "taste_dossiers" DROP CONSTRAINT "taste_dossiers_body_check";--> statement-breakpoint
ALTER TABLE "taste_dossiers" ADD COLUMN "curator_run_id" integer;--> statement-breakpoint
ALTER TABLE "curator_pick_sources" ADD CONSTRAINT "curator_pick_sources_pick_fk" FOREIGN KEY ("run_id","position") REFERENCES "public"."curator_picks"("run_id","position") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curator_picks" ADD CONSTRAINT "curator_picks_run_id_curator_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."curator_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curator_picks" ADD CONSTRAINT "curator_picks_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curator_picks" ADD CONSTRAINT "curator_picks_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "curator_picks_valid_title_unique" ON "curator_picks" USING btree ("run_id","title_id") WHERE "curator_picks"."outcome" = 'valid';--> statement-breakpoint
ALTER TABLE "taste_dossiers" ADD CONSTRAINT "taste_dossiers_curator_run_id_curator_runs_id_fk" FOREIGN KEY ("curator_run_id") REFERENCES "public"."curator_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taste_dossiers" ADD CONSTRAINT "taste_dossiers_note_check" CHECK ("taste_dossiers"."source" <> 'curator' or "taste_dossiers"."note" ~ '[^[:space:]]');--> statement-breakpoint
ALTER TABLE "taste_dossiers" ADD CONSTRAINT "taste_dossiers_run_check" CHECK (("taste_dossiers"."source" = 'curator') = ("taste_dossiers"."curator_run_id" is not null));--> statement-breakpoint
ALTER TABLE "taste_dossiers" ADD CONSTRAINT "taste_dossiers_body_check" CHECK ("taste_dossiers"."body" ~ '[^[:space:]]');
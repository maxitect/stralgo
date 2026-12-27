CREATE TYPE "public"."version_name" AS ENUM('standard', 'chance', 'engine');--> statement-breakpoint
CREATE TYPE "public"."version_side" AS ENUM('present', 'version');--> statement-breakpoint
CREATE TABLE "version_runs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "version_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"version" "version_name" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "version_titles" (
	"version_run_id" integer NOT NULL,
	"viewer_id" integer NOT NULL,
	"title_id" text NOT NULL,
	"side" "version_side" NOT NULL,
	CONSTRAINT "version_titles_version_run_id_viewer_id_title_id_pk" PRIMARY KEY("version_run_id","viewer_id","title_id")
);
--> statement-breakpoint
CREATE TABLE "version_verdicts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "version_verdicts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"version_run_id" integer NOT NULL,
	"viewer_id" integer NOT NULL,
	"title_id" text NOT NULL,
	"verdict" "verdict",
	"answered_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "version_verdicts_version_run_id_viewer_id_title_id_answered_at_unique" UNIQUE("version_run_id","viewer_id","title_id","answered_at")
);
--> statement-breakpoint
ALTER TABLE "version_titles" ADD CONSTRAINT "version_titles_version_run_id_version_runs_id_fk" FOREIGN KEY ("version_run_id") REFERENCES "public"."version_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "version_titles" ADD CONSTRAINT "version_titles_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "version_titles" ADD CONSTRAINT "version_titles_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "version_verdicts" ADD CONSTRAINT "version_verdicts_title_fk" FOREIGN KEY ("version_run_id","viewer_id","title_id") REFERENCES "public"."version_titles"("version_run_id","viewer_id","title_id") ON DELETE no action ON UPDATE no action;
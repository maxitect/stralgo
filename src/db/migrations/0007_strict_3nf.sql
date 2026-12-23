CREATE TYPE "public"."job_run_counter" AS ENUM('episodes_added', 'episodes_updated');--> statement-breakpoint
CREATE TABLE "title_audience_viewers" (
	"title_id" text NOT NULL,
	"viewer_id" integer NOT NULL,
	CONSTRAINT "title_audience_viewers_title_id_viewer_id_pk" PRIMARY KEY("title_id","viewer_id")
);
--> statement-breakpoint
CREATE TABLE "job_run_counts" (
	"job_run_id" integer NOT NULL,
	"counter" "job_run_counter" NOT NULL,
	"value" integer NOT NULL,
	CONSTRAINT "job_run_counts_job_run_id_counter_pk" PRIMARY KEY("job_run_id","counter"),
	CONSTRAINT "job_run_counts_value_check" CHECK ("job_run_counts"."value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "library_items" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "library_items" CASCADE;--> statement-breakpoint
ALTER TABLE "title_audiences" DROP CONSTRAINT "title_audiences_viewer_id_viewers_id_fk";
--> statement-breakpoint
DROP INDEX "library_snapshots_title_id_captured_at_index";--> statement-breakpoint
ALTER TABLE "title_audiences" DROP CONSTRAINT "title_audiences_title_id_viewer_id_pk";--> statement-breakpoint
ALTER TABLE "title_audiences" ADD PRIMARY KEY ("title_id");--> statement-breakpoint
ALTER TABLE "title_audience_viewers" ADD CONSTRAINT "title_audience_viewers_title_id_title_audiences_title_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."title_audiences"("title_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_audience_viewers" ADD CONSTRAINT "title_audience_viewers_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_run_counts" ADD CONSTRAINT "job_run_counts_job_run_id_job_runs_id_fk" FOREIGN KEY ("job_run_id") REFERENCES "public"."job_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "library_snapshots_title_id_captured_at_id_index" ON "library_snapshots" USING btree ("title_id","captured_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
ALTER TABLE "title_audiences" DROP COLUMN "viewer_id";--> statement-breakpoint
ALTER TABLE "job_runs" DROP COLUMN "episodes_added";--> statement-breakpoint
ALTER TABLE "job_runs" DROP COLUMN "episodes_updated";--> statement-breakpoint
ALTER TABLE "titles" DROP COLUMN "season_count";--> statement-breakpoint
ALTER TABLE "titles" DROP COLUMN "episode_count";--> statement-breakpoint
ALTER TABLE "title_audiences" ADD CONSTRAINT "title_audiences_confidence_check" CHECK ("title_audiences"."confidence" between 0 and 1);--> statement-breakpoint
CREATE VIEW "public"."library_items" AS (select distinct on ("library_snapshots"."title_id") "title_id", "name", "stremio_type", "removed", "temp", "ctime", "mtime", "last_watched", "time_watched", "time_offset", "duration", "overall_time_watched", "times_watched", "flagged_watched", "video_id", "watched" from "library_snapshots" order by "library_snapshots"."title_id", "library_snapshots"."captured_at" desc, "library_snapshots"."id" desc);
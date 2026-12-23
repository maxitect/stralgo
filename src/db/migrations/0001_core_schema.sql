CREATE TYPE "public"."job_outcome" AS ENUM('running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."title_source" AS ENUM('library', 'tmdb_related', 'tmdb_discover', 'tmdb_trending', 'people', 'curator');--> statement-breakpoint
CREATE TYPE "public"."title_type" AS ENUM('movie', 'series');--> statement-breakpoint
CREATE TABLE "job_runs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "job_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"job_name" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"outcome" "job_outcome" DEFAULT 'running' NOT NULL,
	"error" text,
	"rows_read" integer DEFAULT 0 NOT NULL,
	"rows_written" integer DEFAULT 0 NOT NULL,
	"rows_skipped" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "library_items" (
	"title_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"stremio_type" text NOT NULL,
	"removed" boolean NOT NULL,
	"temp" boolean NOT NULL,
	"ctime" timestamp with time zone,
	"mtime" timestamp with time zone NOT NULL,
	"last_watched" timestamp with time zone,
	"time_watched" bigint NOT NULL,
	"time_offset" bigint NOT NULL,
	"duration" bigint NOT NULL,
	"overall_time_watched" bigint NOT NULL,
	"times_watched" integer NOT NULL,
	"flagged_watched" integer NOT NULL,
	"video_id" text,
	"watched" text
);
--> statement-breakpoint
CREATE TABLE "library_snapshots" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "library_snapshots_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title_id" text NOT NULL,
	"name" text NOT NULL,
	"stremio_type" text NOT NULL,
	"removed" boolean NOT NULL,
	"temp" boolean NOT NULL,
	"ctime" timestamp with time zone,
	"mtime" timestamp with time zone NOT NULL,
	"last_watched" timestamp with time zone,
	"time_watched" bigint NOT NULL,
	"time_offset" bigint NOT NULL,
	"duration" bigint NOT NULL,
	"overall_time_watched" bigint NOT NULL,
	"times_watched" integer NOT NULL,
	"flagged_watched" integer NOT NULL,
	"video_id" text,
	"watched" text,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "title_sources" (
	"title_id" text NOT NULL,
	"source" "title_source" NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seed_title_id" text,
	CONSTRAINT "title_sources_title_id_source_pk" PRIMARY KEY("title_id","source")
);
--> statement-breakpoint
CREATE TABLE "titles" (
	"imdb_id" text PRIMARY KEY NOT NULL,
	"tmdb_id" integer,
	"type" "title_type" NOT NULL,
	"name" text NOT NULL,
	"original_language" text,
	"release_date" date,
	"runtime" integer,
	"overview" text,
	"tagline" text,
	"season_count" integer,
	"episode_count" integer,
	"enriched_at" timestamp with time zone,
	CONSTRAINT "titles_type_tmdb_id_unique" UNIQUE("type","tmdb_id")
);
--> statement-breakpoint
CREATE TABLE "viewers" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "viewers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "viewers_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "library_items" ADD CONSTRAINT "library_items_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_snapshots" ADD CONSTRAINT "library_snapshots_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_sources" ADD CONSTRAINT "title_sources_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_sources" ADD CONSTRAINT "title_sources_seed_title_id_titles_imdb_id_fk" FOREIGN KEY ("seed_title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "library_snapshots_title_id_captured_at_index" ON "library_snapshots" USING btree ("title_id","captured_at");--> statement-breakpoint
CREATE FUNCTION "reject_library_snapshot_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "library_snapshots_append_only"
BEFORE UPDATE OR DELETE ON "library_snapshots"
FOR EACH ROW EXECUTE FUNCTION "reject_library_snapshot_change"();

CREATE TYPE "public"."stremio_kind" AS ENUM('mark', 'like');--> statement-breakpoint
CREATE TYPE "public"."stremio_wanted" AS ENUM('watched', 'unwatched', 'loved', 'liked', 'none');--> statement-breakpoint
CREATE TABLE "stremio_decisions" (
	"title_id" text NOT NULL,
	"kind" "stremio_kind" NOT NULL,
	"wanted" "stremio_wanted" NOT NULL,
	"answered_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "stremio_decisions_title_id_kind_pk" PRIMARY KEY("title_id","kind"),
	CONSTRAINT "stremio_decisions_kind_check" CHECK (("stremio_decisions"."kind" = 'mark') = ("stremio_decisions"."wanted" in ('watched', 'unwatched')))
);
--> statement-breakpoint
CREATE TABLE "stremio_replacement" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"asked_at" timestamp (3) with time zone NOT NULL,
	"counted_at" timestamp (3) with time zone,
	"failed_at" timestamp (3) with time zone,
	"confirmed_at" timestamp (3) with time zone,
	"marks" boolean DEFAULT false NOT NULL,
	"likes" boolean DEFAULT false NOT NULL,
	"marks_added" integer DEFAULT 0 NOT NULL,
	"marks_removed" integer DEFAULT 0 NOT NULL,
	"likes_set" integer DEFAULT 0 NOT NULL,
	"likes_removed" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "stremio_replacement_one_row" CHECK ("stremio_replacement"."id" = 1),
	CONSTRAINT "stremio_replacement_counts_check" CHECK (least("stremio_replacement"."marks_added", "stremio_replacement"."marks_removed", "stremio_replacement"."likes_set", "stremio_replacement"."likes_removed") >= 0),
	CONSTRAINT "stremio_replacement_confirmed_check" CHECK ("stremio_replacement"."confirmed_at" is null or "stremio_replacement"."counted_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "stremio_rewrites" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "stremio_rewrites_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title_id" text NOT NULL,
	"item_ctime" timestamp (3) with time zone NOT NULL,
	"last_watched" timestamp (3) with time zone,
	"times_watched" integer NOT NULL,
	"time_offset" bigint NOT NULL,
	"own_times_watched" integer NOT NULL,
	"own_time_offset" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stremio_rewrites_counts_check" CHECK (least("stremio_rewrites"."times_watched", "stremio_rewrites"."time_offset", "stremio_rewrites"."own_times_watched", "stremio_rewrites"."own_time_offset") >= 0)
);
--> statement-breakpoint
ALTER TABLE "stremio_decisions" ADD CONSTRAINT "stremio_decisions_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stremio_rewrites" ADD CONSTRAINT "stremio_rewrites_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stremio_rewrites_title_id_index" ON "stremio_rewrites" USING btree ("title_id");
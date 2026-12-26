CREATE TYPE "public"."addition_outcome" AS ENUM('added', 'no_imdb_id', 'gone', 'failed');--> statement-breakpoint
CREATE TYPE "public"."lookup_subject" AS ENUM('title', 'person');--> statement-breakpoint
ALTER TYPE "public"."title_source" ADD VALUE 'added';--> statement-breakpoint
CREATE TABLE "additions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "additions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"lookup_id" integer NOT NULL,
	"position" integer NOT NULL,
	"opinion" "opinion",
	"taste" "taste",
	"answered_at" timestamp (3) with time zone NOT NULL,
	"requested_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp (3) with time zone,
	"finished_at" timestamp (3) with time zone,
	"outcome" "addition_outcome",
	"title_id" text,
	CONSTRAINT "additions_one_answer_check" CHECK (num_nonnulls("additions"."opinion", "additions"."taste") = 1),
	CONSTRAINT "additions_outcome_check" CHECK (("additions"."outcome" is null) = ("additions"."finished_at" is null))
);
--> statement-breakpoint
CREATE TABLE "lookup_result_titles" (
	"lookup_id" integer NOT NULL,
	"position" integer NOT NULL,
	"rank" integer NOT NULL,
	"name" text NOT NULL,
	"year" integer,
	CONSTRAINT "lookup_result_titles_lookup_id_position_rank_pk" PRIMARY KEY("lookup_id","position","rank")
);
--> statement-breakpoint
CREATE TABLE "lookup_results" (
	"lookup_id" integer NOT NULL,
	"position" integer NOT NULL,
	"tmdb_id" integer NOT NULL,
	"type" "title_type",
	"name" text NOT NULL,
	"department" text,
	"year" integer,
	"image_path" text,
	"popularity" double precision NOT NULL,
	CONSTRAINT "lookup_results_lookup_id_position_pk" PRIMARY KEY("lookup_id","position")
);
--> statement-breakpoint
CREATE TABLE "lookups" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lookups_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" text NOT NULL,
	"viewer_id" integer NOT NULL,
	"subject" "lookup_subject" NOT NULL,
	"query" text NOT NULL,
	"requested_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp (3) with time zone,
	"finished_at" timestamp (3) with time zone,
	"failed" boolean DEFAULT false NOT NULL,
	CONSTRAINT "lookups_failed_check" CHECK (not "lookups"."failed" or "lookups"."finished_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "additions" ADD CONSTRAINT "additions_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "additions" ADD CONSTRAINT "additions_result_fk" FOREIGN KEY ("lookup_id","position") REFERENCES "public"."lookup_results"("lookup_id","position") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lookup_result_titles" ADD CONSTRAINT "lookup_result_titles_result_fk" FOREIGN KEY ("lookup_id","position") REFERENCES "public"."lookup_results"("lookup_id","position") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lookup_results" ADD CONSTRAINT "lookup_results_lookup_id_lookups_id_fk" FOREIGN KEY ("lookup_id") REFERENCES "public"."lookups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lookups" ADD CONSTRAINT "lookups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lookups" ADD CONSTRAINT "lookups_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;
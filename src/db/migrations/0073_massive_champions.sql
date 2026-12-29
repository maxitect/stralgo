CREATE TYPE "public"."learner_measure" AS ENUM('hits_5', 'recall_5', 'log_rank_5', 'recall_15', 'order', 'order_like_votes', 'order_alone', 'rows_liked', 'rows_refused', 'lower_share');--> statement-breakpoint
CREATE TYPE "public"."learner_name" AS ENUM('linear');--> statement-breakpoint
CREATE TYPE "public"."learner_row_group" AS ENUM('for_us', 'own');--> statement-breakpoint
CREATE TYPE "public"."learner_test_kind" AS ENUM('test', 'confirmation');--> statement-breakpoint
CREATE TYPE "public"."learner_test_section" AS ENUM('watches_5', 'watches_15', 'order', 'rows', 'rows_films', 'rows_series', 'share');--> statement-breakpoint
CREATE TYPE "public"."learner_test_state" AS ENUM('waiting', 'running', 'paused', 'done', 'stopped', 'failed');--> statement-breakpoint
ALTER TYPE "public"."chain_head" ADD VALUE 'experiments';--> statement-breakpoint
ALTER TYPE "public"."version_name" ADD VALUE 'linear';--> statement-breakpoint
CREATE TABLE "learner_choices" (
	"learner" "learner_name" PRIMARY KEY NOT NULL,
	"asking" boolean NOT NULL,
	"chosen_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "learner_read_answers" (
	"viewer_id" integer NOT NULL,
	"title_id" text NOT NULL,
	"test_id" integer,
	CONSTRAINT "learner_read_answers_viewer_id_title_id_pk" PRIMARY KEY("viewer_id","title_id")
);
--> statement-breakpoint
CREATE TABLE "learner_test_figures" (
	"test_id" integer NOT NULL,
	"viewer_id" integer NOT NULL,
	"measure" "learner_measure" NOT NULL,
	"row_group" "learner_row_group",
	"title_type" "title_type",
	"engine" double precision NOT NULL,
	"learner" double precision NOT NULL,
	"low" double precision,
	"high" double precision,
	"of" integer,
	CONSTRAINT "learner_test_figures_test_id_viewer_id_measure_row_group_title_type_unique" UNIQUE NULLS NOT DISTINCT("test_id","viewer_id","measure","row_group","title_type"),
	CONSTRAINT "learner_test_figures_interval_check" CHECK (("learner_test_figures"."low" is null) = ("learner_test_figures"."high" is null)),
	CONSTRAINT "learner_test_figures_group_check" CHECK ("learner_test_figures"."row_group" is not null or "learner_test_figures"."title_type" is null)
);
--> statement-breakpoint
CREATE TABLE "learner_test_parts" (
	"test_id" integer NOT NULL,
	"section" "learner_test_section" NOT NULL,
	"viewer_id" integer,
	CONSTRAINT "learner_test_parts_test_id_section_viewer_id_unique" UNIQUE NULLS NOT DISTINCT("test_id","section","viewer_id")
);
--> statement-breakpoint
CREATE TABLE "learner_test_points" (
	"test_id" integer NOT NULL,
	"point" smallint NOT NULL,
	"passed" boolean NOT NULL,
	CONSTRAINT "learner_test_points_test_id_point_pk" PRIMARY KEY("test_id","point"),
	CONSTRAINT "learner_test_points_point_check" CHECK ("learner_test_points"."point" between 1 and 6)
);
--> statement-breakpoint
CREATE TABLE "learner_tests" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "learner_tests_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"learner" "learner_name" NOT NULL,
	"kind" "learner_test_kind" NOT NULL,
	"state" "learner_test_state" DEFAULT 'waiting' NOT NULL,
	"requested_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp (3) with time zone,
	"finished_at" timestamp (3) with time zone,
	"as_of" timestamp (3) with time zone,
	"stop_requested" boolean DEFAULT false NOT NULL,
	"seconds" double precision DEFAULT 0 NOT NULL,
	"error" text,
	CONSTRAINT "learner_tests_finished_check" CHECK (("learner_tests"."state" in ('done', 'stopped', 'failed')) = ("learner_tests"."finished_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "learner_read_answers" ADD CONSTRAINT "learner_read_answers_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner_read_answers" ADD CONSTRAINT "learner_read_answers_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner_read_answers" ADD CONSTRAINT "learner_read_answers_test_id_learner_tests_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."learner_tests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner_test_figures" ADD CONSTRAINT "learner_test_figures_test_id_learner_tests_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."learner_tests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner_test_figures" ADD CONSTRAINT "learner_test_figures_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner_test_parts" ADD CONSTRAINT "learner_test_parts_test_id_learner_tests_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."learner_tests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner_test_parts" ADD CONSTRAINT "learner_test_parts_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner_test_points" ADD CONSTRAINT "learner_test_points_test_id_learner_tests_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."learner_tests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "learner_tests_unfinished_unique" ON "learner_tests" USING btree ((true)) WHERE "learner_tests"."state" in ('waiting', 'running', 'paused');
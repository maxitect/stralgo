CREATE TYPE "public"."category_outcome" AS ENUM('judged', 'failed', 'unanswered');--> statement-breakpoint
CREATE TYPE "public"."category_run_kind" AS ENUM('all', 'new', 'listed', 'import');--> statement-breakpoint
CREATE TYPE "public"."category_verdict" AS ENUM('about', 'unsure');--> statement-breakpoint
CREATE TABLE "category_call_titles" (
	"call_id" integer NOT NULL,
	"title_id" text NOT NULL,
	"request" integer NOT NULL,
	"number" integer NOT NULL,
	"input_hash" text NOT NULL,
	"outcome" "category_outcome",
	CONSTRAINT "category_call_titles_call_id_title_id_pk" PRIMARY KEY("call_id","title_id"),
	CONSTRAINT "category_call_titles_call_id_request_number_unique" UNIQUE("call_id","request","number")
);
--> statement-breakpoint
CREATE TABLE "category_calls" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "category_calls_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"run_id" integer NOT NULL,
	"key" uuid DEFAULT gen_random_uuid() NOT NULL,
	"batched" boolean NOT NULL,
	"batch_id" text,
	"opened_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp (3) with time zone,
	"reserved_usd" numeric(10, 6) NOT NULL,
	"cost_usd" numeric(10, 6),
	CONSTRAINT "category_calls_key_unique" UNIQUE("key"),
	CONSTRAINT "category_calls_batch_id_unique" UNIQUE("batch_id"),
	CONSTRAINT "category_calls_closed_check" CHECK (("category_calls"."closed_at" is null) = ("category_calls"."cost_usd" is null)),
	CONSTRAINT "category_calls_batch_check" CHECK ("category_calls"."batched" or "category_calls"."batch_id" is null),
	CONSTRAINT "category_calls_usd_check" CHECK ("category_calls"."reserved_usd" >= 0 and "category_calls"."cost_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "category_corrections" (
	"title_id" text NOT NULL,
	"category" text NOT NULL,
	"belongs" boolean NOT NULL,
	"user_id" text,
	"corrected_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "category_corrections_title_id_category_pk" PRIMARY KEY("title_id","category"),
	CONSTRAINT "category_corrections_category_slug" CHECK ("category_corrections"."category" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE TABLE "category_definitions" (
	"version_id" integer NOT NULL,
	"category" text NOT NULL,
	"definition" text NOT NULL,
	CONSTRAINT "category_definitions_version_id_category_pk" PRIMARY KEY("version_id","category")
);
--> statement-breakpoint
CREATE TABLE "category_run_changes" (
	"run_id" integer NOT NULL,
	"title_id" text NOT NULL,
	"category" text NOT NULL,
	"joined" boolean NOT NULL,
	CONSTRAINT "category_run_changes_run_id_title_id_category_pk" PRIMARY KEY("run_id","title_id","category")
);
--> statement-breakpoint
CREATE TABLE "category_runs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "category_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" "category_run_kind" NOT NULL,
	"version_id" integer NOT NULL,
	"model" text NOT NULL,
	"started_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "category_versions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "category_versions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"hash" text NOT NULL,
	CONSTRAINT "category_versions_hash_unique" UNIQUE("hash")
);
--> statement-breakpoint
CREATE TABLE "title_categories" (
	"title_id" text NOT NULL,
	"category" text NOT NULL,
	"verdict" "category_verdict" NOT NULL,
	"reason" text NOT NULL,
	CONSTRAINT "title_categories_title_id_category_pk" PRIMARY KEY("title_id","category")
);
--> statement-breakpoint
CREATE TABLE "title_judgements" (
	"title_id" text PRIMARY KEY NOT NULL,
	"call_id" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "category_call_titles" ADD CONSTRAINT "category_call_titles_call_id_category_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."category_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_call_titles" ADD CONSTRAINT "category_call_titles_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_calls" ADD CONSTRAINT "category_calls_run_id_category_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."category_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_corrections" ADD CONSTRAINT "category_corrections_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_corrections" ADD CONSTRAINT "category_corrections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_definitions" ADD CONSTRAINT "category_definitions_version_id_category_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."category_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_run_changes" ADD CONSTRAINT "category_run_changes_run_id_category_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."category_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_run_changes" ADD CONSTRAINT "category_run_changes_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_runs" ADD CONSTRAINT "category_runs_version_id_category_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."category_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_categories" ADD CONSTRAINT "title_categories_title_id_title_judgements_title_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."title_judgements"("title_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_judgements" ADD CONSTRAINT "title_judgements_call_title_fk" FOREIGN KEY ("call_id","title_id") REFERENCES "public"."category_call_titles"("call_id","title_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "category_call_titles_title_index" ON "category_call_titles" USING btree ("title_id");--> statement-breakpoint
CREATE UNIQUE INDEX "category_runs_open_unique" ON "category_runs" USING btree ("kind") WHERE "category_runs"."finished_at" is null;--> statement-breakpoint
CREATE INDEX "title_categories_category_index" ON "title_categories" USING btree ("category");
CREATE TABLE "title_related" (
	"seed_title_id" text NOT NULL,
	"title_id" text NOT NULL,
	CONSTRAINT "title_related_seed_title_id_title_id_pk" PRIMARY KEY("seed_title_id","title_id")
);
--> statement-breakpoint
CREATE TABLE "recommendation_items" (
	"run_id" integer NOT NULL,
	"row_id" text NOT NULL,
	"rank" integer NOT NULL,
	"title_id" text NOT NULL,
	"reason" text NOT NULL,
	"score" double precision,
	"taste" double precision,
	"quality" double precision,
	"freshness" double precision,
	"intent" double precision,
	"curator" double precision,
	"decay" double precision,
	CONSTRAINT "recommendation_items_run_id_row_id_rank_pk" PRIMARY KEY("run_id","row_id","rank"),
	CONSTRAINT "recommendation_items_run_id_title_id_unique" UNIQUE("run_id","title_id")
);
--> statement-breakpoint
CREATE TABLE "recommendation_runs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "recommendation_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"engine" text NOT NULL,
	"outcome" "job_outcome" DEFAULT 'running' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "titles" ADD COLUMN "popularity" double precision;--> statement-breakpoint
ALTER TABLE "titles" ADD COLUMN "expanded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "title_related" ADD CONSTRAINT "title_related_seed_title_id_titles_imdb_id_fk" FOREIGN KEY ("seed_title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_related" ADD CONSTRAINT "title_related_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_items" ADD CONSTRAINT "recommendation_items_run_id_recommendation_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."recommendation_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_items" ADD CONSTRAINT "recommendation_items_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;
CREATE TABLE "favourite_row_items" (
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
	"people" double precision,
	"decay" double precision,
	CONSTRAINT "favourite_row_items_run_id_row_id_rank_pk" PRIMARY KEY("run_id","row_id","rank"),
	CONSTRAINT "favourite_row_items_run_id_row_id_title_id_unique" UNIQUE("run_id","row_id","title_id"),
	CONSTRAINT "favourite_row_items_row" CHECK ("favourite_row_items"."row_id" like 'fav-%')
);
--> statement-breakpoint
CREATE TABLE "home_rows" (
	"row_id" text PRIMARY KEY NOT NULL,
	"shown" boolean NOT NULL,
	"position" integer,
	"type" "title_type",
	CONSTRAINT "home_rows_position" CHECK ("home_rows"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "installed_rows" (
	"row_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "installed_rows_position_unique" UNIQUE("position"),
	CONSTRAINT "installed_rows_position" CHECK ("installed_rows"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "verdicts" DROP CONSTRAINT "verdicts_run_item_fk";
--> statement-breakpoint
ALTER TABLE "favourite_row_items" ADD CONSTRAINT "favourite_row_items_run_id_recommendation_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."recommendation_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favourite_row_items" ADD CONSTRAINT "favourite_row_items_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "favourite_row_items_run_id_title_id_index" ON "favourite_row_items" USING btree ("run_id","title_id");--> statement-breakpoint
ALTER TABLE "verdicts" ADD CONSTRAINT "verdicts_run_id_recommendation_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."recommendation_runs"("id") ON DELETE no action ON UPDATE no action;
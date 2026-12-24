CREATE TABLE "recommendation_off_taste_picks" (
	"run_id" integer NOT NULL,
	"title_id" text NOT NULL,
	CONSTRAINT "recommendation_off_taste_picks_run_id_title_id_pk" PRIMARY KEY("run_id","title_id")
);
--> statement-breakpoint
ALTER TABLE "recommendation_off_taste_picks" ADD CONSTRAINT "recommendation_off_taste_picks_run_id_recommendation_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."recommendation_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_off_taste_picks" ADD CONSTRAINT "recommendation_off_taste_picks_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;
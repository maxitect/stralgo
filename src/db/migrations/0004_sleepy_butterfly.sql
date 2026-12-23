CREATE TABLE "series_episodes" (
	"title_id" text NOT NULL,
	"season_number" integer NOT NULL,
	"episode_number" integer NOT NULL,
	"air_date" date,
	CONSTRAINT "series_episodes_title_id_season_number_episode_number_pk" PRIMARY KEY("title_id","season_number","episode_number")
);
--> statement-breakpoint
ALTER TABLE "job_runs" ADD COLUMN "episodes_added" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "job_runs" ADD COLUMN "episodes_updated" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "series_episodes" ADD CONSTRAINT "series_episodes_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;
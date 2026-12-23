ALTER TYPE "public"."job_run_counter" ADD VALUE 'ratings_inserted';--> statement-breakpoint
ALTER TYPE "public"."job_run_counter" ADD VALUE 'ratings_updated';--> statement-breakpoint
CREATE TABLE "imdb_ratings" (
	"imdb_id" text PRIMARY KEY NOT NULL,
	"average_rating" double precision NOT NULL,
	"vote_count" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "imdb_ratings_average_rating_check" CHECK ("imdb_ratings"."average_rating" between 1 and 10),
	CONSTRAINT "imdb_ratings_vote_count_check" CHECK ("imdb_ratings"."vote_count" > 0)
);

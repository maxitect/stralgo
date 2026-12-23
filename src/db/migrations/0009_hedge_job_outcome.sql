ALTER TABLE "title_sources" DROP CONSTRAINT "title_sources_seed_title_id_titles_imdb_id_fk";
--> statement-breakpoint
ALTER TABLE "title_sources" DROP COLUMN "seed_title_id";--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_outcome_check" CHECK (case "job_runs"."outcome"
        when 'running' then "job_runs"."finished_at" is null and "job_runs"."error" is null
        when 'succeeded' then "job_runs"."finished_at" is not null and "job_runs"."error" is null
        else "job_runs"."finished_at" is not null and "job_runs"."error" is not null
      end);
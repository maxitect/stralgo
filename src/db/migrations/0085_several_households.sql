ALTER TYPE "public"."job_outcome" ADD VALUE 'left_out';--> statement-breakpoint
CREATE TABLE "household_costs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "household_costs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"feature" "ai_feature" NOT NULL,
	"booked_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"most_usd" double precision NOT NULL,
	"cost_usd" double precision,
	"household_id" integer DEFAULT nullif(current_setting('stralgo.household', true), '')::int NOT NULL,
	CONSTRAINT "household_costs_feature" CHECK ("household_costs"."feature" <> 'categories'),
	CONSTRAINT "household_costs_usd" CHECK ("household_costs"."most_usd" >= 0 and "household_costs"."cost_usd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "household_costs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- It stands on the unique key that the primary one replaces, and comes back at the end
ALTER TABLE "title_audience_viewers" DROP CONSTRAINT "title_audience_viewers_title_id_household_fk";--> statement-breakpoint
ALTER TABLE "title_audiences" DROP CONSTRAINT "title_audiences_household_title_id_unique";--> statement-breakpoint
ALTER TABLE "dismissals" DROP CONSTRAINT "dismissals_household_title_id_unique";--> statement-breakpoint
ALTER TABLE "taste_dossiers" DROP CONSTRAINT "taste_dossiers_viewer_id_version_unique";--> statement-breakpoint
ALTER TABLE "impressions" DROP CONSTRAINT "impressions_household_title_id_row_id_shown_on_unique";--> statement-breakpoint
ALTER TABLE "viewers" DROP CONSTRAINT "viewers_slug_unique";--> statement-breakpoint
ALTER TABLE "category_corrections" DROP CONSTRAINT "category_corrections_household_title_id_category_unique";--> statement-breakpoint
ALTER TABLE "player_event_counts" DROP CONSTRAINT "player_event_counts_household_day_action_unique";--> statement-breakpoint
ALTER TABLE "ai_choices" DROP CONSTRAINT "ai_choices_household_feature_unique";--> statement-breakpoint
ALTER TABLE "household_settings" DROP CONSTRAINT "household_settings_household_unique";--> statement-breakpoint
ALTER TABLE "job_times" DROP CONSTRAINT "job_times_household_job_unique";--> statement-breakpoint
ALTER TABLE "release_regions" DROP CONSTRAINT "release_regions_region_unique";--> statement-breakpoint
ALTER TABLE "release_regions" DROP CONSTRAINT "release_regions_household_position_unique";--> statement-breakpoint
ALTER TABLE "stremio_connection" DROP CONSTRAINT "stremio_connection_household_unique";--> statement-breakpoint
ALTER TABLE "stremio_marking" DROP CONSTRAINT "stremio_marking_household_unique";--> statement-breakpoint
ALTER TABLE "stremio_announcement" DROP CONSTRAINT "stremio_announcement_household_unique";--> statement-breakpoint
ALTER TABLE "home_rows" DROP CONSTRAINT "home_rows_household_row_id_unique";--> statement-breakpoint
ALTER TABLE "installed_rows" DROP CONSTRAINT "installed_rows_position_unique";--> statement-breakpoint
ALTER TABLE "installed_rows" DROP CONSTRAINT "installed_rows_household_row_id_unique";--> statement-breakpoint
ALTER TABLE "stremio_decisions" DROP CONSTRAINT "stremio_decisions_household_title_id_kind_unique";--> statement-breakpoint
ALTER TABLE "stremio_replacement" DROP CONSTRAINT "stremio_replacement_household_unique";--> statement-breakpoint
ALTER TABLE "picked_titles" DROP CONSTRAINT "picked_titles_household_title_id_unique";--> statement-breakpoint
ALTER TABLE "tvs" DROP CONSTRAINT "tvs_address_unique";--> statement-breakpoint
ALTER TABLE "learner_choices" DROP CONSTRAINT "learner_choices_household_learner_unique";--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_outcome_check";--> statement-breakpoint
ALTER TABLE "household_settings" DROP CONSTRAINT "household_settings_one_row";--> statement-breakpoint
ALTER TABLE "stremio_connection" DROP CONSTRAINT "stremio_connection_one_row";--> statement-breakpoint
ALTER TABLE "stremio_marking" DROP CONSTRAINT "stremio_marking_one_row";--> statement-breakpoint
ALTER TABLE "stremio_announcement" DROP CONSTRAINT "stremio_announcement_one_row";--> statement-breakpoint
ALTER TABLE "stremio_replacement" DROP CONSTRAINT "stremio_replacement_one_row";--> statement-breakpoint
DROP INDEX "job_requests_waiting_unique";--> statement-breakpoint
DROP INDEX "users_one_admin";--> statement-breakpoint
DROP INDEX "stremio_marks_standing_unique";--> statement-breakpoint
DROP INDEX "stremio_likes_standing_unique";--> statement-breakpoint
DROP INDEX "learner_tests_unfinished_unique";--> statement-breakpoint
ALTER TABLE "impressions" DROP CONSTRAINT "impressions_title_id_row_id_shown_on_pk";--> statement-breakpoint
ALTER TABLE "category_corrections" DROP CONSTRAINT "category_corrections_title_id_category_pk";--> statement-breakpoint
ALTER TABLE "player_event_counts" DROP CONSTRAINT "player_event_counts_day_action_pk";--> statement-breakpoint
ALTER TABLE "stremio_decisions" DROP CONSTRAINT "stremio_decisions_title_id_kind_pk";--> statement-breakpoint
ALTER TABLE "external_watches" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "title_audience_viewers" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "title_audiences" DROP CONSTRAINT "title_audiences_pkey";--> statement-breakpoint
ALTER TABLE "title_audiences" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "curator_pick_sources" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "curator_picks" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "curator_runs" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "curator_trace_calls" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "curator_trace_results" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "curator_trace_searches" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "curator_traces" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "dismissals" DROP CONSTRAINT "dismissals_pkey";--> statement-breakpoint
ALTER TABLE "dismissals" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "opinion_dismissals" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "dossier_refreshes" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "taste_dossiers" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "impressions" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "job_requests" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "job_runs" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "library_snapshots" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "title_opinions" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "favourite_row_items" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "recommendation_items" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "recommendation_off_taste_picks" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "recommendation_runs" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "viewers" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "company_tastes" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "concept_tastes" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "keyword_tastes" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "network_tastes" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "never_candidates" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "never_checks" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "person_tastes" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "taste_offers" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "invites" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "seen_ratings" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "verdicts" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "setup_put_away" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "additions" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "lookup_result_titles" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "lookup_results" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "lookups" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "category_corrections" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "picks_notices" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "taste_notices" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "title_notices" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "player_event_counts" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "picks_pushes" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "taste_pushes" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "title_pushes" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "ai_choices" DROP CONSTRAINT "ai_choices_pkey";--> statement-breakpoint
ALTER TABLE "ai_choices" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "household_settings" DROP CONSTRAINT "household_settings_pkey";--> statement-breakpoint
ALTER TABLE "household_settings" ADD PRIMARY KEY ("household_id");--> statement-breakpoint
ALTER TABLE "household_settings" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "job_times" DROP CONSTRAINT "job_times_pkey";--> statement-breakpoint
ALTER TABLE "job_times" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "release_regions" DROP CONSTRAINT "release_regions_pkey";--> statement-breakpoint
ALTER TABLE "release_regions" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "stremio_connection" DROP CONSTRAINT "stremio_connection_pkey";--> statement-breakpoint
ALTER TABLE "stremio_connection" ADD PRIMARY KEY ("household_id");--> statement-breakpoint
ALTER TABLE "stremio_connection" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "stremio_marking" DROP CONSTRAINT "stremio_marking_pkey";--> statement-breakpoint
ALTER TABLE "stremio_marking" ADD PRIMARY KEY ("household_id");--> statement-breakpoint
ALTER TABLE "stremio_marking" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "stremio_marks" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "stremio_announcement" DROP CONSTRAINT "stremio_announcement_pkey";--> statement-breakpoint
ALTER TABLE "stremio_announcement" ADD PRIMARY KEY ("household_id");--> statement-breakpoint
ALTER TABLE "stremio_announcement" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "stremio_likes" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "stremio_notices" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "version_runs" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "version_titles" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "version_verdicts" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "home_rows" DROP CONSTRAINT "home_rows_pkey";--> statement-breakpoint
ALTER TABLE "home_rows" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "installed_rows" DROP CONSTRAINT "installed_rows_pkey";--> statement-breakpoint
ALTER TABLE "installed_rows" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "stremio_decisions" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "stremio_replacement" DROP CONSTRAINT "stremio_replacement_pkey";--> statement-breakpoint
ALTER TABLE "stremio_replacement" ADD PRIMARY KEY ("household_id");--> statement-breakpoint
ALTER TABLE "stremio_replacement" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "stremio_rewrites" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "picked_titles" DROP CONSTRAINT "picked_titles_pkey";--> statement-breakpoint
ALTER TABLE "picked_titles" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "description_searches" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "tvs" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "outside_items" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "outside_marks" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "outside_plays" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "outside_ratings" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "outside_replaced_opinions" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "outside_sources" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "trakt_connections" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "learner_choices" DROP CONSTRAINT "learner_choices_pkey";--> statement-breakpoint
ALTER TABLE "learner_choices" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "learner_read_answers" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "learner_test_figures" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "learner_test_parts" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "learner_test_points" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "learner_tests" ALTER COLUMN "household_id" SET DEFAULT nullif(current_setting('stralgo.household', true), '')::int;--> statement-breakpoint
ALTER TABLE "title_audiences" ADD CONSTRAINT "title_audiences_household_id_title_id_pk" PRIMARY KEY("household_id","title_id");--> statement-breakpoint
ALTER TABLE "dismissals" ADD CONSTRAINT "dismissals_household_id_title_id_pk" PRIMARY KEY("household_id","title_id");--> statement-breakpoint
ALTER TABLE "impressions" ADD CONSTRAINT "impressions_household_id_title_id_row_id_shown_on_pk" PRIMARY KEY("household_id","title_id","row_id","shown_on");--> statement-breakpoint
ALTER TABLE "category_corrections" ADD CONSTRAINT "category_corrections_household_id_title_id_category_pk" PRIMARY KEY("household_id","title_id","category");--> statement-breakpoint
ALTER TABLE "player_event_counts" ADD CONSTRAINT "player_event_counts_household_id_day_action_pk" PRIMARY KEY("household_id","day","action");--> statement-breakpoint
ALTER TABLE "ai_choices" ADD CONSTRAINT "ai_choices_household_id_feature_pk" PRIMARY KEY("household_id","feature");--> statement-breakpoint
ALTER TABLE "job_times" ADD CONSTRAINT "job_times_household_id_job_pk" PRIMARY KEY("household_id","job");--> statement-breakpoint
ALTER TABLE "release_regions" ADD CONSTRAINT "release_regions_household_id_position_pk" PRIMARY KEY("household_id","position");--> statement-breakpoint
ALTER TABLE "home_rows" ADD CONSTRAINT "home_rows_household_id_row_id_pk" PRIMARY KEY("household_id","row_id");--> statement-breakpoint
ALTER TABLE "installed_rows" ADD CONSTRAINT "installed_rows_household_id_row_id_pk" PRIMARY KEY("household_id","row_id");--> statement-breakpoint
ALTER TABLE "stremio_decisions" ADD CONSTRAINT "stremio_decisions_household_id_title_id_kind_pk" PRIMARY KEY("household_id","title_id","kind");--> statement-breakpoint
ALTER TABLE "picked_titles" ADD CONSTRAINT "picked_titles_household_id_title_id_pk" PRIMARY KEY("household_id","title_id");--> statement-breakpoint
ALTER TABLE "learner_choices" ADD CONSTRAINT "learner_choices_household_id_learner_pk" PRIMARY KEY("household_id","learner");--> statement-breakpoint
ALTER TABLE "households" ADD COLUMN "month_usd" double precision;--> statement-breakpoint
ALTER TABLE "households" ADD COLUMN "token_hash" text;--> statement-breakpoint
ALTER TABLE "household_costs" ADD CONSTRAINT "household_costs_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "household_costs_household_id_booked_at_index" ON "household_costs" USING btree ("household_id","booked_at");--> statement-breakpoint
ALTER TABLE "households" ADD CONSTRAINT "households_token_hash_unique" UNIQUE("token_hash");--> statement-breakpoint
ALTER TABLE "households" ADD CONSTRAINT "households_month_usd" CHECK ("households"."month_usd" >= 0 and ("households"."id" = 1) = ("households"."month_usd" is null));--> statement-breakpoint
ALTER TABLE "households" ADD CONSTRAINT "households_token_hash" CHECK ("households"."token_hash" is null or ("households"."token_hash" ~ '^[0-9a-f]{64}$' and "households"."id" <> 1));--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_outcome_check" CHECK (case "job_runs"."outcome"
        when 'running' then "job_runs"."finished_at" is null and "job_runs"."error" is null
        when 'failed' then "job_runs"."finished_at" is not null and "job_runs"."error" is not null
        else "job_runs"."finished_at" is not null and "job_runs"."error" is null
      end);--> statement-breakpoint
ALTER TABLE "tvs" ADD CONSTRAINT "tvs_first_household" CHECK ("tvs"."household_id" = 1);--> statement-breakpoint
CREATE POLICY "of_household" ON "household_costs" AS PERMISSIVE FOR ALL TO public USING (household_id = current_setting('stralgo.household')::int);--> statement-breakpoint
ALTER TABLE "title_audience_viewers" ADD CONSTRAINT "title_audience_viewers_title_id_household_fk" FOREIGN KEY ("household_id","title_id") REFERENCES "public"."title_audiences"("household_id","title_id") ON DELETE cascade ON UPDATE no action;

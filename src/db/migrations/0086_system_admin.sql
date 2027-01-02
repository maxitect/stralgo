CREATE TYPE "public"."strategy_measure" AS ENUM('recall_5', 'log_rank_5', 'recall_15', 'log_rank_15', 'order', 'order_like_votes', 'order_alone', 'rows_liked', 'rows_refused', 'lower_share', 'yes_share');--> statement-breakpoint
CREATE TYPE "public"."strategy_name" AS ENUM('linear', 'tabpfn', 'standard', 'chance', 'backtest');--> statement-breakpoint
CREATE TYPE "public"."strategy_source" AS ENUM('test', 'confirmation', 'comparison', 'backtest');--> statement-breakpoint
CREATE TABLE "strategy_offers" (
	"learner" "learner_name" PRIMARY KEY NOT NULL,
	"offered" boolean NOT NULL,
	"changed_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "strategy_result_figures" (
	"result_id" integer NOT NULL,
	"person" smallint NOT NULL,
	"measure" "strategy_measure" NOT NULL,
	"row_group" "learner_row_group",
	"title_type" "title_type",
	"engine" numeric(8, 3) NOT NULL,
	"strategy" numeric(8, 3) NOT NULL,
	"low" numeric(8, 3),
	"high" numeric(8, 3),
	"household_id" integer DEFAULT nullif(current_setting('stralgo.household', true), '')::int NOT NULL,
	CONSTRAINT "strategy_result_figures_result_id_person_measure_row_group_title_type_unique" UNIQUE NULLS NOT DISTINCT("result_id","person","measure","row_group","title_type"),
	CONSTRAINT "strategy_result_figures_interval" CHECK (("strategy_result_figures"."low" is null) = ("strategy_result_figures"."high" is null))
);
--> statement-breakpoint
ALTER TABLE "strategy_result_figures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "strategy_result_people" (
	"result_id" integer NOT NULL,
	"person" smallint NOT NULL,
	"answers" integer NOT NULL,
	"watches" integer,
	"household_id" integer DEFAULT nullif(current_setting('stralgo.household', true), '')::int NOT NULL,
	CONSTRAINT "strategy_result_people_result_id_person_pk" PRIMARY KEY("result_id","person"),
	CONSTRAINT "strategy_result_people_household_unique" UNIQUE("household_id","result_id","person"),
	CONSTRAINT "strategy_result_people_person" CHECK ("strategy_result_people"."person" > 0),
	CONSTRAINT "strategy_result_people_tens" CHECK ("strategy_result_people"."answers" >= 0 and "strategy_result_people"."answers" % 10 = 0 and "strategy_result_people"."watches" >= 0 and "strategy_result_people"."watches" % 10 = 0)
);
--> statement-breakpoint
ALTER TABLE "strategy_result_people" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "strategy_result_points" (
	"result_id" integer NOT NULL,
	"point" smallint NOT NULL,
	"passed" boolean NOT NULL,
	"household_id" integer DEFAULT nullif(current_setting('stralgo.household', true), '')::int NOT NULL,
	CONSTRAINT "strategy_result_points_result_id_point_pk" PRIMARY KEY("result_id","point"),
	CONSTRAINT "strategy_result_points_point" CHECK ("strategy_result_points"."point" between 1 and 6)
);
--> statement-breakpoint
ALTER TABLE "strategy_result_points" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "strategy_results" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "strategy_results_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"strategy" "strategy_name" NOT NULL,
	"source" "strategy_source" NOT NULL,
	"version" text NOT NULL,
	"stored_on" date NOT NULL,
	"too_few" smallint NOT NULL,
	"household_id" integer DEFAULT nullif(current_setting('stralgo.household', true), '')::int NOT NULL,
	CONSTRAINT "strategy_results_household_id_unique" UNIQUE("household_id","id"),
	CONSTRAINT "strategy_results_too_few" CHECK ("strategy_results"."too_few" >= 0)
);
--> statement-breakpoint
ALTER TABLE "strategy_results" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "system_admin_link" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "system_admin_link_one_row" CHECK ("system_admin_link"."id" = 1)
);
--> statement-breakpoint
ALTER VIEW "public"."instance_ai_choices" SET (check_option = cascaded);--> statement-breakpoint
ALTER VIEW "public"."instance_job_times" SET (check_option = cascaded);--> statement-breakpoint
ALTER VIEW "public"."instance_settings" SET (check_option = cascaded);--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "household_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "households" ADD COLUMN "shares_results" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- On to begin with for the household of whoever runs the instance. Any other is asked first (SPEC §9.8)
UPDATE "households" SET "shares_results" = true WHERE "id" = 1;--> statement-breakpoint
ALTER TABLE "strategy_result_figures" ADD CONSTRAINT "strategy_result_figures_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_result_figures" ADD CONSTRAINT "strategy_result_figures_person_household_fk" FOREIGN KEY ("household_id","result_id","person") REFERENCES "public"."strategy_result_people"("household_id","result_id","person") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_result_people" ADD CONSTRAINT "strategy_result_people_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_result_people" ADD CONSTRAINT "strategy_result_people_result_id_household_fk" FOREIGN KEY ("household_id","result_id") REFERENCES "public"."strategy_results"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_result_points" ADD CONSTRAINT "strategy_result_points_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_result_points" ADD CONSTRAINT "strategy_result_points_result_id_household_fk" FOREIGN KEY ("household_id","result_id") REFERENCES "public"."strategy_results"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_results" ADD CONSTRAINT "strategy_results_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "users_one_system_admin" ON "users" USING btree ("role") WHERE "users"."role" = 'system';--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_household_or_system" CHECK (("users"."role" = 'system') = ("users"."household_id" is null) and ("users"."household_id" is not null or "users"."viewer_id" is null));--> statement-breakpoint
CREATE VIEW "public"."system_clock" AS (select s.timezone from household_settings s where s.household_id = 1);--> statement-breakpoint
CREATE VIEW "public"."system_household_costs" AS (
  select c.household_id, date_trunc('month', c.booked_at at time zone coalesce((select s.timezone from household_settings s where s.household_id = c.household_id), 'UTC'))::date as month,
    sum(coalesce(c.cost_usd, c.most_usd)) as usd
  from household_costs c group by 1, 2);--> statement-breakpoint
CREATE VIEW "public"."system_household_jobs" AS (
  select distinct on (r.household_id, r.job_name) r.household_id, r.job_name, r.outcome,
    (r.finished_at at time zone coalesce((select s.timezone from household_settings s where s.household_id = r.household_id), 'UTC'))::date as ended_on
  from job_runs r
  where r.household_id is not null and r.outcome <> 'running' and r.job_name not in ('push right after', 'embed added')
  order by r.household_id, r.job_name, r.started_at desc, r.id desc);--> statement-breakpoint
CREATE VIEW "public"."system_households" AS (
  select h.id, h.name, h.month_usd, h.shares_results,
    (select max((r.created_at at time zone coalesce((select s.timezone from household_settings s where s.household_id = r.household_id), 'UTC'))::date) from recommendation_runs r
      where r.household_id = h.id and r.outcome = 'succeeded') as rows_made_on
  from households h);--> statement-breakpoint
CREATE VIEW "public"."system_jobs" AS (
  select j.job_name, l.outcome, l.started_at, l.finished_at, e.outcome as ended_outcome, s.finished_at as succeeded_at
  from (select distinct job_name from job_runs where household_id is null) j
  cross join lateral (select r.outcome, r.started_at, r.finished_at from job_runs r
    where r.household_id is null and r.job_name = j.job_name order by r.started_at desc, r.id desc limit 1) l
  left join lateral (select r.outcome from job_runs r
    where r.household_id is null and r.job_name = j.job_name and r.outcome <> 'running' order by r.started_at desc, r.id desc limit 1) e on true
  left join lateral (select max(r.finished_at) as finished_at from job_runs r
    where r.household_id is null and r.job_name = j.job_name and r.outcome = 'succeeded') s on true);--> statement-breakpoint
CREATE VIEW "public"."system_requests" AS (select q.job_name, q.argument from job_requests q where q.household_id is null and q.started_at is null);--> statement-breakpoint
CREATE VIEW "public"."system_result_figures" AS (
  select f.result_id, f.person, f.measure, f.row_group, f.title_type, f.engine::float8 as engine, f.strategy::float8 as strategy,
    f.low::float8 as low, f.high::float8 as high from strategy_result_figures f);--> statement-breakpoint
CREATE VIEW "public"."system_result_people" AS (select p.result_id, p.person, p.answers, p.watches from strategy_result_people p);--> statement-breakpoint
CREATE VIEW "public"."system_result_points" AS (select p.result_id, p.point, p.passed from strategy_result_points p);--> statement-breakpoint
CREATE VIEW "public"."system_results" AS (select r.id, r.household_id, r.strategy, r.source, r.version, r.stored_on, r.too_few from strategy_results r);--> statement-breakpoint
CREATE POLICY "of_household" ON "strategy_result_figures" AS PERMISSIVE FOR ALL TO public USING (household_id = current_setting('stralgo.household')::int);--> statement-breakpoint
CREATE POLICY "of_household" ON "strategy_result_people" AS PERMISSIVE FOR ALL TO public USING (household_id = current_setting('stralgo.household')::int);--> statement-breakpoint
CREATE POLICY "of_household" ON "strategy_result_points" AS PERMISSIVE FOR ALL TO public USING (household_id = current_setting('stralgo.household')::int);--> statement-breakpoint
CREATE POLICY "of_household" ON "strategy_results" AS PERMISSIVE FOR ALL TO public USING (household_id = current_setting('stralgo.household')::int);
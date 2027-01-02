CREATE TABLE "household_invitations" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "household_invitations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"code_hash" text NOT NULL,
	"name" text NOT NULL,
	"country" text NOT NULL,
	"month_usd" double precision NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "household_invitations_code_hash_unique" UNIQUE("code_hash"),
	CONSTRAINT "household_invitations_code_hash" CHECK ("household_invitations"."code_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "household_invitations_name" CHECK ("household_invitations"."name" <> ''),
	CONSTRAINT "household_invitations_country" CHECK ("household_invitations"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "household_invitations_month_usd" CHECK ("household_invitations"."month_usd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "households" ADD COLUMN "leaving_in" "xid8";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "told_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "households" ADD CONSTRAINT "households_first_stays" CHECK ("households"."id" <> 1 or "households"."leaving_in" is null);--> statement-breakpoint
CREATE VIEW "public"."system_invitations" AS (select i.id, i.name, i.country, i.month_usd, i.expires_at from household_invitations i where i.expires_at > now());--> statement-breakpoint
-- Replaced and not dropped, so that the version before keeps its right to it
CREATE OR REPLACE VIEW "public"."system_households" AS (
  select h.id, h.name, h.month_usd, h.shares_results,
    (select max((r.created_at at time zone coalesce((select s.timezone from household_settings s where s.household_id = r.household_id), 'UTC'))::date) from recommendation_runs r
      where r.household_id = h.id and r.outcome = 'succeeded') as rows_made_on,
    h.id = 1 or exists (select from stremio_connection s where s.household_id = h.id)
      or exists (select from recommendation_runs r where r.household_id = h.id) as set_up
  from households h);
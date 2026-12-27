CREATE TYPE "public"."chain_head" AS ENUM('sync', 'ratings', 'imdb-genres', 'categories', 'rebuild', 'expand', 'curator', 'backup', 'dossier-refresh', 'push', 'prune-lookups', 'backfill');--> statement-breakpoint
CREATE TABLE "household_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"region" text,
	"language" text,
	"timezone" text,
	"timezone_chosen_at" timestamp (3) with time zone,
	"row_shared" text,
	"row_viewer" text,
	"row_single" text,
	"row_picks" text,
	"row_because" text,
	"category_run_usd" double precision,
	"category_month_usd" double precision,
	CONSTRAINT "household_settings_one_row" CHECK ("household_settings"."id" = 1),
	CONSTRAINT "household_settings_region" CHECK ("household_settings"."region" ~ '^[A-Z]{2}$'),
	CONSTRAINT "household_settings_not_empty" CHECK ('' not in (coalesce("household_settings"."language", '-'), coalesce("household_settings"."timezone", '-'), coalesce("household_settings"."row_shared", '-'), coalesce("household_settings"."row_viewer", '-'), coalesce("household_settings"."row_single", '-'), coalesce("household_settings"."row_picks", '-'), coalesce("household_settings"."row_because", '-'))),
	CONSTRAINT "household_settings_timezone_dated" CHECK (("household_settings"."timezone" is null) = ("household_settings"."timezone_chosen_at" is null)),
	CONSTRAINT "household_settings_limits" CHECK ("household_settings"."category_run_usd" > 0 and "household_settings"."category_month_usd" > 0)
);
--> statement-breakpoint
CREATE TABLE "job_times" (
	"job" "chain_head" PRIMARY KEY NOT NULL,
	"at" text NOT NULL,
	"chosen_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_times_at" CHECK ("job_times"."at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
--> statement-breakpoint
CREATE TABLE "release_regions" (
	"position" integer PRIMARY KEY NOT NULL,
	"region" text NOT NULL,
	CONSTRAINT "release_regions_region_unique" UNIQUE("region"),
	CONSTRAINT "release_regions_region" CHECK ("release_regions"."region" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
ALTER TABLE "viewers" ADD COLUMN "name_chosen" boolean DEFAULT false NOT NULL;
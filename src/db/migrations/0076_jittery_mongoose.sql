ALTER TABLE "household_settings" ADD COLUMN "trakt_client_id" text;--> statement-breakpoint
ALTER TABLE "trakt_connections" ADD COLUMN "redirect_uri" text;--> statement-breakpoint
ALTER TABLE "household_settings" ADD CONSTRAINT "household_settings_trakt_client_id" CHECK ("household_settings"."trakt_client_id" ~ '^[A-Za-z0-9_-]{20,128}$');
ALTER TABLE "people" ADD COLUMN "profile_path" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "profile_fetched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_profile_path_asked" CHECK ("people"."profile_path" is null or "people"."profile_fetched_at" is not null);
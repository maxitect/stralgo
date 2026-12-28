CREATE TABLE "picked_titles" (
	"title_id" text PRIMARY KEY NOT NULL,
	"added_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"added_by" text
);
--> statement-breakpoint
ALTER TABLE "household_settings" DROP CONSTRAINT "household_settings_not_empty";--> statement-breakpoint
ALTER TABLE "household_settings" ADD COLUMN "row_picked" text;--> statement-breakpoint
ALTER TABLE "picked_titles" ADD CONSTRAINT "picked_titles_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "picked_titles" ADD CONSTRAINT "picked_titles_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_settings" ADD CONSTRAINT "household_settings_not_empty" CHECK ('' not in (coalesce("household_settings"."language", '-'), coalesce("household_settings"."timezone", '-'), coalesce("household_settings"."row_shared", '-'), coalesce("household_settings"."row_viewer", '-'), coalesce("household_settings"."row_single", '-'), coalesce("household_settings"."row_picks", '-'), coalesce("household_settings"."row_because", '-'), coalesce("household_settings"."row_picked", '-')));
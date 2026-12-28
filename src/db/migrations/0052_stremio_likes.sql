CREATE TYPE "public"."stremio_rating" AS ENUM('liked', 'loved');--> statement-breakpoint
CREATE TABLE "stremio_announcement" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"announced_at" timestamp (3) with time zone NOT NULL,
	"started_at" timestamp (3) with time zone,
	CONSTRAINT "stremio_announcement_one_row" CHECK ("stremio_announcement"."id" = 1),
	CONSTRAINT "stremio_announcement_started_check" CHECK ("stremio_announcement"."started_at" >= "stremio_announcement"."announced_at")
);
--> statement-breakpoint
CREATE TABLE "stremio_likes" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "stremio_likes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title_id" text NOT NULL,
	"status" "stremio_rating" NOT NULL,
	"sent_status" "stremio_rating",
	"previous_watched" boolean DEFAULT false NOT NULL,
	"left_at" timestamp (3) with time zone,
	"taken_back_at" timestamp (3) with time zone,
	CONSTRAINT "stremio_likes_left_check" CHECK ("stremio_likes"."left_at" is null or "stremio_likes"."sent_status" is null)
);
--> statement-breakpoint
CREATE TABLE "stremio_notices" (
	"user_id" text PRIMARY KEY NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cleared_at" timestamp with time zone,
	CONSTRAINT "stremio_notices_cleared_check" CHECK ("stremio_notices"."cleared_at" >= "stremio_notices"."read_at")
);
--> statement-breakpoint
ALTER TABLE "household_settings" ADD COLUMN "stremio_marks" boolean;--> statement-breakpoint
ALTER TABLE "household_settings" ADD COLUMN "stremio_likes" boolean;--> statement-breakpoint
ALTER TABLE "stremio_likes" ADD CONSTRAINT "stremio_likes_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stremio_notices" ADD CONSTRAINT "stremio_notices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stremio_likes_standing_unique" ON "stremio_likes" USING btree ("title_id") WHERE "stremio_likes"."taken_back_at" is null;
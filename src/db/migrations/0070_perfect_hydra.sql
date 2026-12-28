ALTER TABLE "outside_sources" ADD COLUMN "refused_status" integer;--> statement-breakpoint
ALTER TABLE "outside_sources" ADD COLUMN "refused_since" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "outside_sources" ADD COLUMN "refused_at" timestamp (3) with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "outside_sources_feed_unique" ON "outside_sources" USING btree ("viewer_id",lower("name")) WHERE "outside_sources"."kind" = 'letterboxd_feed';--> statement-breakpoint
ALTER TABLE "outside_sources" ADD CONSTRAINT "outside_sources_refused_check" CHECK (num_nulls("outside_sources"."refused_status", "outside_sources"."refused_since", "outside_sources"."refused_at") in (0, 3));
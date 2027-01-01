ALTER TABLE "people" ADD COLUMN "gone_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "series_episodes" ADD COLUMN "read_at" timestamp with time zone DEFAULT now() NOT NULL;
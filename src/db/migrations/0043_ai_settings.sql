CREATE TYPE "public"."ai_feature" AS ENUM('curator', 'dossier_refresh', 'categories');--> statement-breakpoint
CREATE TYPE "public"."ai_provider" AS ENUM('api', 'host');--> statement-breakpoint
CREATE TABLE "ai_choices" (
	"feature" "ai_feature" PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"provider" "ai_provider" NOT NULL,
	"chosen_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_host_reports" (
	"feature" "ai_feature" PRIMARY KEY NOT NULL,
	"reported_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dossier_refreshes" ADD COLUMN "provider" "ai_provider" DEFAULT 'api' NOT NULL;--> statement-breakpoint
ALTER TABLE "category_runs" ADD COLUMN "provider" "ai_provider" DEFAULT 'api' NOT NULL;
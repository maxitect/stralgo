CREATE TYPE "public"."learner_device" AS ENUM('cpu', 'cuda');--> statement-breakpoint
ALTER TYPE "public"."version_name" ADD VALUE 'tabpfn';--> statement-breakpoint
ALTER TYPE "public"."learner_name" ADD VALUE 'tabpfn';--> statement-breakpoint
CREATE TABLE "learner_service" (
	"learner" "learner_name" PRIMARY KEY NOT NULL,
	"answering" boolean NOT NULL,
	"seen_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"checked_at" timestamp (3) with time zone,
	"version" text,
	"device" "learner_device",
	"processors" double precision,
	"memory_bytes" bigint,
	"gpu_name" text,
	"gpu_free_bytes" bigint,
	"fit_seconds" double precision,
	"block_seconds" double precision,
	"check_error" text,
	CONSTRAINT "learner_service_check_check" CHECK (num_nulls("learner_service"."checked_at", "learner_service"."version", "learner_service"."device", "learner_service"."processors", "learner_service"."memory_bytes") in (0, 5)),
	CONSTRAINT "learner_service_gpu_check" CHECK (("learner_service"."gpu_name" is null) = ("learner_service"."gpu_free_bytes" is null)),
	CONSTRAINT "learner_service_trial_check" CHECK (("learner_service"."fit_seconds" is null) = ("learner_service"."block_seconds" is null))
);
--> statement-breakpoint
ALTER TABLE "learner_tests" ADD COLUMN "device" "learner_device";--> statement-breakpoint
ALTER TABLE "learner_tests" ADD COLUMN "service_version" text;--> statement-breakpoint
ALTER TABLE "learner_tests" ADD COLUMN "calls" integer;--> statement-breakpoint
ALTER TABLE "learner_tests" ADD COLUMN "fetched" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "learner_tests" ADD COLUMN "fetch_seconds" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "learner_tests" ADD COLUMN "progressed_at" timestamp (3) with time zone;
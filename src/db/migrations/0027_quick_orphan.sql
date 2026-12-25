ALTER TYPE "public"."dossier_source" ADD VALUE 'refresh';--> statement-breakpoint
CREATE TABLE "dossier_refreshes" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "dossier_refreshes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"viewer_id" integer,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"error" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "dossier_refreshes_finished_check" CHECK ("dossier_refreshes"."error" is null or "dossier_refreshes"."finished_at" is not null),
	CONSTRAINT "dossier_refreshes_tokens_check" CHECK ("dossier_refreshes"."input_tokens" >= 0 and "dossier_refreshes"."output_tokens" >= 0)
);
--> statement-breakpoint
CREATE TABLE "job_requests" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "job_requests_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"job_name" text NOT NULL,
	"argument" text DEFAULT '' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "job_requests_finished_check" CHECK ("job_requests"."finished_at" is null or "job_requests"."started_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "taste_dossiers" ADD COLUMN "household_notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "dossier_refreshes" ADD CONSTRAINT "dossier_refreshes_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "job_requests_waiting_unique" ON "job_requests" USING btree ("job_name","argument") WHERE "job_requests"."started_at" is null;
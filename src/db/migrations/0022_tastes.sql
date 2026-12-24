CREATE TYPE "public"."taste" AS ENUM('love', 'fine', 'less', 'never', 'skip');--> statement-breakpoint
CREATE TABLE "concept_tastes" (
	"viewer_id" integer NOT NULL,
	"concept" text NOT NULL,
	"answer" "taste" NOT NULL,
	"answered_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "concept_tastes_viewer_id_concept_pk" PRIMARY KEY("viewer_id","concept"),
	CONSTRAINT "concept_tastes_concept_slug" CHECK ("concept_tastes"."concept" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE TABLE "person_tastes" (
	"viewer_id" integer NOT NULL,
	"person_id" integer NOT NULL,
	"answer" "taste" DEFAULT 'love' NOT NULL,
	"answered_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "person_tastes_viewer_id_person_id_pk" PRIMARY KEY("viewer_id","person_id")
);
--> statement-breakpoint
ALTER TABLE "concept_tastes" ADD CONSTRAINT "concept_tastes_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_tastes" ADD CONSTRAINT "person_tastes_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_tastes" ADD CONSTRAINT "person_tastes_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;
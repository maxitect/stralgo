CREATE TABLE "dismissals" (
	"title_id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opinion_dismissals" (
	"title_id" text NOT NULL,
	"viewer_id" integer NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"previous_opinion" "opinion",
	"previous_updated_at" timestamp (3) with time zone,
	CONSTRAINT "opinion_dismissals_title_id_viewer_id_pk" PRIMARY KEY("title_id","viewer_id"),
	CONSTRAINT "opinion_dismissals_previous_check" CHECK (("opinion_dismissals"."previous_opinion" is null) = ("opinion_dismissals"."previous_updated_at" is null))
);
--> statement-breakpoint
ALTER TABLE "external_watches" ADD COLUMN "from_dismiss" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "dismissals" ADD CONSTRAINT "dismissals_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opinion_dismissals" ADD CONSTRAINT "opinion_dismissals_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opinion_dismissals" ADD CONSTRAINT "opinion_dismissals_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;
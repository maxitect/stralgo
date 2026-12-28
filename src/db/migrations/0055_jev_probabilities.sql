ALTER TYPE "public"."ai_provider" ADD VALUE 'jev';--> statement-breakpoint
CREATE TABLE "title_probabilities" (
	"title_id" text NOT NULL,
	"category" text NOT NULL,
	"probability" numeric(5, 4) NOT NULL,
	CONSTRAINT "title_probabilities_title_id_category_pk" PRIMARY KEY("title_id","category"),
	CONSTRAINT "title_probabilities_probability_check" CHECK ("title_probabilities"."probability" between 0 and 1)
);
--> statement-breakpoint
ALTER TABLE "category_definitions" ADD COLUMN "cut" numeric(5, 4);--> statement-breakpoint
ALTER TABLE "title_probabilities" ADD CONSTRAINT "title_probabilities_title_id_title_judgements_title_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."title_judgements"("title_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "title_probabilities_category_index" ON "title_probabilities" USING btree ("category");--> statement-breakpoint
ALTER TABLE "dossier_refreshes" ADD CONSTRAINT "dossier_refreshes_jev_check" CHECK ("dossier_refreshes"."provider"::text <> 'jev');--> statement-breakpoint
ALTER TABLE "category_definitions" ADD CONSTRAINT "category_definitions_cut_check" CHECK ("category_definitions"."cut" > 0 and "category_definitions"."cut" <= 1);--> statement-breakpoint
ALTER TABLE "ai_choices" ADD CONSTRAINT "ai_choices_jev_check" CHECK ("ai_choices"."provider"::text <> 'jev' or "ai_choices"."feature" = 'categories');
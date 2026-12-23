CREATE TABLE "impressions" (
	"title_id" text NOT NULL,
	"row_id" text NOT NULL,
	"position" integer NOT NULL,
	"shown_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "impressions_title_id_row_id_shown_on_pk" PRIMARY KEY("title_id","row_id","shown_on"),
	CONSTRAINT "impressions_position_check" CHECK ("impressions"."position" >= 1)
);
--> statement-breakpoint
ALTER TABLE "impressions" ADD CONSTRAINT "impressions_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "impressions_shown_on_index" ON "impressions" USING btree ("shown_on");
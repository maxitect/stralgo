CREATE TABLE "title_years" (
	"title_id" text PRIMARY KEY NOT NULL,
	"start_year" integer NOT NULL,
	"end_year" integer,
	CONSTRAINT "title_years_order_check" CHECK ("title_years"."end_year" >= "title_years"."start_year")
);
--> statement-breakpoint
ALTER TABLE "title_years" ADD CONSTRAINT "title_years_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;
CREATE TABLE "title_home_releases" (
	"title_id" text NOT NULL,
	"country_code" text NOT NULL,
	"released_on" date NOT NULL,
	CONSTRAINT "title_home_releases_title_id_country_code_pk" PRIMARY KEY("title_id","country_code"),
	CONSTRAINT "title_home_releases_country" CHECK ("title_home_releases"."country_code" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
ALTER TABLE "titles" ADD COLUMN "home_releases_read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "title_home_releases" ADD CONSTRAINT "title_home_releases_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;
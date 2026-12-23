CREATE TYPE "public"."title_role" AS ENUM('cast', 'director', 'creator');--> statement-breakpoint
CREATE TABLE "genres" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "keywords" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "networks" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "people" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "title_countries" (
	"title_id" text NOT NULL,
	"country_code" text NOT NULL,
	CONSTRAINT "title_countries_title_id_country_code_pk" PRIMARY KEY("title_id","country_code")
);
--> statement-breakpoint
CREATE TABLE "title_genres" (
	"title_id" text NOT NULL,
	"genre_id" integer NOT NULL,
	CONSTRAINT "title_genres_title_id_genre_id_pk" PRIMARY KEY("title_id","genre_id")
);
--> statement-breakpoint
CREATE TABLE "title_keywords" (
	"title_id" text NOT NULL,
	"keyword_id" integer NOT NULL,
	CONSTRAINT "title_keywords_title_id_keyword_id_pk" PRIMARY KEY("title_id","keyword_id")
);
--> statement-breakpoint
CREATE TABLE "title_networks" (
	"title_id" text NOT NULL,
	"network_id" integer NOT NULL,
	CONSTRAINT "title_networks_title_id_network_id_pk" PRIMARY KEY("title_id","network_id")
);
--> statement-breakpoint
CREATE TABLE "title_people" (
	"title_id" text NOT NULL,
	"person_id" integer NOT NULL,
	"role" "title_role" NOT NULL,
	"billing_order" integer,
	CONSTRAINT "title_people_title_id_person_id_role_pk" PRIMARY KEY("title_id","person_id","role")
);
--> statement-breakpoint
ALTER TABLE "titles" ADD COLUMN "tmdb_vote_average" double precision;--> statement-breakpoint
ALTER TABLE "titles" ADD COLUMN "enrich_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "title_countries" ADD CONSTRAINT "title_countries_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_genres" ADD CONSTRAINT "title_genres_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_genres" ADD CONSTRAINT "title_genres_genre_id_genres_id_fk" FOREIGN KEY ("genre_id") REFERENCES "public"."genres"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_keywords" ADD CONSTRAINT "title_keywords_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_keywords" ADD CONSTRAINT "title_keywords_keyword_id_keywords_id_fk" FOREIGN KEY ("keyword_id") REFERENCES "public"."keywords"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_networks" ADD CONSTRAINT "title_networks_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_networks" ADD CONSTRAINT "title_networks_network_id_networks_id_fk" FOREIGN KEY ("network_id") REFERENCES "public"."networks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_people" ADD CONSTRAINT "title_people_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_people" ADD CONSTRAINT "title_people_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;
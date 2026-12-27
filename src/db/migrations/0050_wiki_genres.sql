ALTER TYPE "public"."chain_head" ADD VALUE 'wiki-genres' BEFORE 'categories';--> statement-breakpoint
CREATE TABLE "title_wiki_reads" (
	"title_id" text PRIMARY KEY NOT NULL,
	"item_id" text,
	"read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "title_wiki_reads_item" CHECK ("title_wiki_reads"."item_id" ~ '^Q[1-9][0-9]*$')
);
--> statement-breakpoint
CREATE TABLE "title_wikidata_genres" (
	"title_id" text NOT NULL,
	"genre_id" text NOT NULL,
	CONSTRAINT "title_wikidata_genres_title_id_genre_id_pk" PRIMARY KEY("title_id","genre_id")
);
--> statement-breakpoint
CREATE TABLE "title_wikipedia_categories" (
	"title_id" text NOT NULL,
	"category_id" integer NOT NULL,
	CONSTRAINT "title_wikipedia_categories_title_id_category_id_pk" PRIMARY KEY("title_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "wikidata_genres" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "wikidata_genres_id" CHECK ("wikidata_genres"."id" ~ '^Q[1-9][0-9]*$')
);
--> statement-breakpoint
CREATE TABLE "wikipedia_categories" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "wikipedia_categories_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	CONSTRAINT "wikipedia_categories_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "title_wiki_reads" ADD CONSTRAINT "title_wiki_reads_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_wikidata_genres" ADD CONSTRAINT "title_wikidata_genres_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_wikidata_genres" ADD CONSTRAINT "title_wikidata_genres_genre_id_wikidata_genres_id_fk" FOREIGN KEY ("genre_id") REFERENCES "public"."wikidata_genres"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_wikipedia_categories" ADD CONSTRAINT "title_wikipedia_categories_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_wikipedia_categories" ADD CONSTRAINT "title_wikipedia_categories_category_id_wikipedia_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."wikipedia_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "title_wikidata_genres_genre_id_index" ON "title_wikidata_genres" USING btree ("genre_id");--> statement-breakpoint
CREATE INDEX "title_wikipedia_categories_category_id_index" ON "title_wikipedia_categories" USING btree ("category_id");
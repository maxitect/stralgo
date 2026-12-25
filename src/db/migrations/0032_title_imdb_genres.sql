CREATE TABLE "title_imdb_genres" (
	"title_id" text NOT NULL,
	"genre" text NOT NULL,
	CONSTRAINT "title_imdb_genres_title_id_genre_pk" PRIMARY KEY("title_id","genre")
);
--> statement-breakpoint
ALTER TABLE "title_imdb_genres" ADD CONSTRAINT "title_imdb_genres_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;
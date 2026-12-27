CREATE TABLE "stremio_marking" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"since" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "stremio_marking_one_row" CHECK ("stremio_marking"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "stremio_marks" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "stremio_marks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title_id" text NOT NULL,
	"item_ctime" timestamp (3) with time zone NOT NULL,
	"created" boolean NOT NULL,
	"marked_at" timestamp (3) with time zone NOT NULL,
	"previous_watched" timestamp (3) with time zone,
	"sent_at" timestamp (3) with time zone,
	"taken_back_at" timestamp (3) with time zone
);
--> statement-breakpoint
ALTER TABLE "stremio_marks" ADD CONSTRAINT "stremio_marks_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stremio_marks_standing_unique" ON "stremio_marks" USING btree ("title_id") WHERE "stremio_marks"."taken_back_at" is null;
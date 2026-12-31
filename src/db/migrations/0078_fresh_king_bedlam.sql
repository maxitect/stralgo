CREATE TYPE "public"."person_role" AS ENUM('actor', 'director', 'creator', 'writer', 'producer', 'composer', 'cinematographer', 'editor');--> statement-breakpoint
CREATE TABLE "person_role_tallies" (
	"person_id" integer NOT NULL,
	"role" "person_role" NOT NULL,
	"titles" integer NOT NULL,
	"weight" integer NOT NULL,
	CONSTRAINT "person_role_tallies_person_id_role_pk" PRIMARY KEY("person_id","role"),
	CONSTRAINT "person_role_tallies_counts" CHECK ("person_role_tallies"."titles" >= 0 and "person_role_tallies"."weight" >= 0)
);
--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "imdb_id" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "known_for" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "facts_fetched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "person_role_tallies" ADD CONSTRAINT "person_role_tallies_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_imdb_id" CHECK ("people"."imdb_id" ~ '^nm[0-9]+$');--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_facts_asked" CHECK (("people"."imdb_id" is null and "people"."known_for" is null) or "people"."facts_fetched_at" is not null);
CREATE TABLE "companies" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "title_companies" (
	"title_id" text NOT NULL,
	"company_id" integer NOT NULL,
	CONSTRAINT "title_companies_title_id_company_id_pk" PRIMARY KEY("title_id","company_id")
);
--> statement-breakpoint
CREATE TABLE "collections" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "company_tastes" (
	"viewer_id" integer NOT NULL,
	"company_id" integer NOT NULL,
	"answer" "taste" NOT NULL,
	"answered_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_tastes_viewer_id_company_id_pk" PRIMARY KEY("viewer_id","company_id")
);
--> statement-breakpoint
CREATE TABLE "network_tastes" (
	"viewer_id" integer NOT NULL,
	"network_id" integer NOT NULL,
	"answer" "taste" NOT NULL,
	"answered_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "network_tastes_viewer_id_network_id_pk" PRIMARY KEY("viewer_id","network_id")
);
--> statement-breakpoint
ALTER TABLE "titles" ADD COLUMN "collection_id" integer;--> statement-breakpoint
ALTER TABLE "titles" ADD COLUMN "production_fetched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "title_companies" ADD CONSTRAINT "title_companies_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_companies" ADD CONSTRAINT "title_companies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_tastes" ADD CONSTRAINT "company_tastes_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_tastes" ADD CONSTRAINT "company_tastes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "network_tastes" ADD CONSTRAINT "network_tastes_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "network_tastes" ADD CONSTRAINT "network_tastes_network_id_networks_id_fk" FOREIGN KEY ("network_id") REFERENCES "public"."networks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "titles" ADD CONSTRAINT "titles_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE no action ON UPDATE no action;
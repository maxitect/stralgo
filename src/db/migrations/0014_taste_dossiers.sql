CREATE TYPE "public"."dossier_source" AS ENUM('draft', 'manual', 'curator');--> statement-breakpoint
CREATE TABLE "taste_dossiers" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "taste_dossiers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"viewer_id" integer,
	"version" integer NOT NULL,
	"body" text NOT NULL,
	"note" text NOT NULL,
	"source" "dossier_source" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "taste_dossiers_viewer_id_version_unique" UNIQUE NULLS NOT DISTINCT("viewer_id","version"),
	CONSTRAINT "taste_dossiers_version_check" CHECK ("taste_dossiers"."version" > 0),
	CONSTRAINT "taste_dossiers_body_check" CHECK ("taste_dossiers"."body" <> '')
);
--> statement-breakpoint
ALTER TABLE "taste_dossiers" ADD CONSTRAINT "taste_dossiers_viewer_id_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."viewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE FUNCTION public.trg_taste_dossiers_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  RAISE EXCEPTION 'taste_dossiers is append-only: % is not allowed', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER trg_taste_dossiers_append_only
BEFORE UPDATE OR DELETE ON public.taste_dossiers
FOR EACH ROW EXECUTE FUNCTION public.trg_taste_dossiers_append_only();

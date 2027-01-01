-- Custom SQL migration file, put your code below! --
-- SPEC §4.1: the lists stored so far are no younger than the details of their series, and the next `enrich` dates them anew
UPDATE "series_episodes" SET "read_at" = "titles"."enriched_at"
FROM "titles"
WHERE "titles"."imdb_id" = "series_episodes"."title_id" AND "titles"."enriched_at" IS NOT NULL;

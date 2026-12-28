-- Custom SQL migration file, put your code below! --
-- SPEC §8.3: a search that forgives. Both extensions are "trusted", so whoever may create in the database may add them
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE EXTENSION IF NOT EXISTS fuzzystrmatch;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE EXCEPTION 'Search needs the PostgreSQL extensions "pg_trgm" and "fuzzystrmatch", and this database user may not create them. As a database administrator, run "CREATE EXTENSION pg_trgm; CREATE EXTENSION fuzzystrmatch;" in this database, then migrate again.'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
-- A name in lower case, without accents and apostrophes, every other run of punctuation as one space. Every name is
-- compared so. The functions name each other with their schema, since a restore builds the indexes with no search path
CREATE FUNCTION public.search_fold(text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE COST 500
AS $$
  SELECT btrim(regexp_replace(
    translate(replace(replace(replace(
      regexp_replace(normalize(lower($1), NFD), '[\u0300-\u036f''’`]', '', 'g'),
      'ß', 'ss'), 'æ', 'ae'), 'œ', 'oe'), 'øłđ', 'old'),
    '[^[:alnum:]]+', ' ', 'g'))
$$;
--> statement-breakpoint
-- Its words, "&" read as "and" and a number in words as figures
CREATE FUNCTION public.search_words(text) RETURNS text[]
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE COST 500
AS $$
  SELECT coalesce(array_agg(
    CASE word
      WHEN 'one' THEN '1' WHEN 'two' THEN '2' WHEN 'three' THEN '3' WHEN 'four' THEN '4' WHEN 'five' THEN '5'
      WHEN 'six' THEN '6' WHEN 'seven' THEN '7' WHEN 'eight' THEN '8' WHEN 'nine' THEN '9' WHEN 'ten' THEN '10'
      WHEN 'eleven' THEN '11' WHEN 'twelve' THEN '12' WHEN 'thirteen' THEN '13' WHEN 'fourteen' THEN '14'
      WHEN 'fifteen' THEN '15' WHEN 'sixteen' THEN '16' WHEN 'seventeen' THEN '17' WHEN 'eighteen' THEN '18'
      WHEN 'nineteen' THEN '19' WHEN 'twenty' THEN '20' WHEN 'thirty' THEN '30' WHEN 'forty' THEN '40'
      WHEN 'fifty' THEN '50' WHEN 'hundred' THEN '100'
      ELSE word
    END ORDER BY place), '{}')
  FROM unnest(string_to_array(public.search_fold(replace($1, '&', ' and ')), ' ')) WITH ORDINALITY AS words(word, place)
  WHERE word <> ''
$$;
--> statement-breakpoint
-- What a name can be found by: its words, each two neighbours as one, and all of them as one ("spiderman", "walle")
CREATE FUNCTION public.search_terms(text) RETURNS text[]
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE COST 500
AS $$
  WITH name AS (SELECT public.search_words($1) AS words)
  SELECT ARRAY(
    SELECT DISTINCT term FROM (
      SELECT unnest(words) AS term FROM name
      UNION ALL
      SELECT words[place] || words[place + 1] FROM name, generate_series(1, cardinality(words) - 1) AS place
      UNION ALL
      SELECT array_to_string(words, '') FROM name
    ) AS terms
    WHERE term <> ''
  )
$$;
--> statement-breakpoint
CREATE FUNCTION public.trg_search_vocabulary_holds_names() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  -- In one order, so that two writers of the same words do not wait for each other
  INSERT INTO public.search_vocabulary (word)
  SELECT term FROM unnest(public.search_terms(NEW.name)) AS term ORDER BY term
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_search_vocabulary_holds_names AFTER INSERT OR UPDATE OF name ON public.titles
FOR EACH ROW EXECUTE FUNCTION public.trg_search_vocabulary_holds_names();
--> statement-breakpoint
CREATE TRIGGER trg_search_vocabulary_holds_names AFTER INSERT OR UPDATE OF name ON public.people
FOR EACH ROW EXECUTE FUNCTION public.trg_search_vocabulary_holds_names();
--> statement-breakpoint
CREATE TRIGGER trg_search_vocabulary_holds_names AFTER INSERT OR UPDATE OF name ON public.companies
FOR EACH ROW EXECUTE FUNCTION public.trg_search_vocabulary_holds_names();
--> statement-breakpoint
CREATE TRIGGER trg_search_vocabulary_holds_names AFTER INSERT OR UPDATE OF name ON public.networks
FOR EACH ROW EXECUTE FUNCTION public.trg_search_vocabulary_holds_names();
--> statement-breakpoint
INSERT INTO public.search_vocabulary (word)
SELECT unnest(public.search_terms(name)) FROM public.titles
UNION SELECT unnest(public.search_terms(name)) FROM public.people
UNION SELECT unnest(public.search_terms(name)) FROM public.companies
UNION SELECT unnest(public.search_terms(name)) FROM public.networks
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- The words being typed, and those a letter or two off
CREATE INDEX search_vocabulary_start_index ON public.search_vocabulary (word text_pattern_ops);
--> statement-breakpoint
CREATE INDEX search_vocabulary_length_index ON public.search_vocabulary (length(word));
--> statement-breakpoint
CREATE INDEX titles_search_terms_index ON public.titles USING gin (public.search_terms(name));
--> statement-breakpoint
CREATE INDEX people_search_terms_index ON public.people USING gin (public.search_terms(name));
--> statement-breakpoint
CREATE INDEX companies_search_terms_index ON public.companies USING gin (public.search_terms(name));
--> statement-breakpoint
CREATE INDEX networks_search_terms_index ON public.networks USING gin (public.search_terms(name));
--> statement-breakpoint
-- A part of a name, wherever it stands
CREATE INDEX titles_search_fold_index ON public.titles USING gin (public.search_fold(name) gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX people_search_fold_index ON public.people USING gin (public.search_fold(name) gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX companies_search_fold_index ON public.companies USING gin (public.search_fold(name) gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX networks_search_fold_index ON public.networks USING gin (public.search_fold(name) gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX title_people_person_id_index ON public.title_people (person_id);
--> statement-breakpoint
-- An index on what a function gives has no figures until the table is analysed, and without them a search takes seconds
ANALYZE public.titles, public.people, public.companies, public.networks, public.title_people, public.search_vocabulary;

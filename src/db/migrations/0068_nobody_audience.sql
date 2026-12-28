-- SPEC §10.3: an audience names at least one viewer, unless the household answered that nobody watched it, and then it
-- names none. Checked at commit. The previous version never sets `nobody`, so it meets no new refusal
CREATE OR REPLACE FUNCTION public.trg_title_audiences_require_viewer() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  of_nobody boolean;
  named boolean;
BEGIN
  -- Lock the audience, so that two transactions cannot each remove what the other counts on
  SELECT nobody INTO of_nobody FROM public.title_audiences WHERE title_id = NEW.title_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  named := EXISTS (SELECT FROM public.title_audience_viewers WHERE title_id = NEW.title_id);
  IF of_nobody AND named THEN
    RAISE EXCEPTION 'an audience of nobody names no viewer' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT of_nobody AND NOT named THEN
    RAISE EXCEPTION 'an audience needs at least one viewer' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER trg_title_audiences_require_viewer ON public.title_audiences;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_title_audiences_require_viewer
AFTER INSERT OR UPDATE OF title_id, nobody ON public.title_audiences
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.trg_title_audiences_require_viewer();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trg_title_audience_viewers_keep_one() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  of_nobody boolean;
BEGIN
  -- Finds nothing when the audience went in the same transaction
  SELECT nobody INTO of_nobody FROM public.title_audiences WHERE title_id = OLD.title_id FOR NO KEY UPDATE;
  IF FOUND AND NOT of_nobody AND NOT EXISTS (SELECT FROM public.title_audience_viewers WHERE title_id = OLD.title_id) THEN
    RAISE EXCEPTION 'an audience needs at least one viewer' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.trg_title_audience_viewers_not_of_nobody() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  of_nobody boolean;
BEGIN
  SELECT nobody INTO of_nobody FROM public.title_audiences WHERE title_id = NEW.title_id FOR NO KEY UPDATE;
  -- The row may be gone again by commit
  IF of_nobody AND EXISTS (SELECT FROM public.title_audience_viewers WHERE title_id = NEW.title_id) THEN
    RAISE EXCEPTION 'an audience of nobody names no viewer' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_title_audience_viewers_not_of_nobody
AFTER INSERT OR UPDATE OF title_id ON public.title_audience_viewers
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.trg_title_audience_viewers_not_of_nobody();

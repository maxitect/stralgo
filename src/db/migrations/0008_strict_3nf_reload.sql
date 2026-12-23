INSERT INTO public.title_audiences (title_id, source, confidence, decided_at)
  SELECT DISTINCT title_id, source, confidence, decided_at FROM pg_temp.old_audiences;
--> statement-breakpoint
INSERT INTO public.title_audience_viewers (title_id, viewer_id)
  SELECT title_id, viewer_id FROM pg_temp.old_audiences;
--> statement-breakpoint
INSERT INTO public.job_run_counts (job_run_id, counter, value)
  SELECT id, 'episodes_added'::public.job_run_counter, episodes_added FROM pg_temp.old_episode_counts
  WHERE episodes_added <> 0
  UNION ALL
  SELECT id, 'episodes_updated'::public.job_run_counter, episodes_updated FROM pg_temp.old_episode_counts
  WHERE episodes_updated <> 0;
--> statement-breakpoint
-- An audience has at least one viewer, checked at commit (SPEC §10.3)
CREATE FUNCTION public.trg_title_audiences_require_viewer() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  -- Lock the audience, so that two transactions cannot each remove what the other counts on
  PERFORM FROM public.title_audiences WHERE title_id = NEW.title_id FOR NO KEY UPDATE;
  IF FOUND AND NOT EXISTS (SELECT FROM public.title_audience_viewers WHERE title_id = NEW.title_id) THEN
    RAISE EXCEPTION 'an audience needs at least one viewer' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_title_audiences_require_viewer
AFTER INSERT OR UPDATE OF title_id ON public.title_audiences
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.trg_title_audiences_require_viewer();
--> statement-breakpoint
CREATE FUNCTION public.trg_title_audience_viewers_keep_one() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  -- Finds nothing when the audience went in the same transaction
  PERFORM FROM public.title_audiences WHERE title_id = OLD.title_id FOR NO KEY UPDATE;
  IF FOUND AND NOT EXISTS (SELECT FROM public.title_audience_viewers WHERE title_id = OLD.title_id) THEN
    RAISE EXCEPTION 'an audience needs at least one viewer' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_title_audience_viewers_keep_one
AFTER DELETE OR UPDATE ON public.title_audience_viewers
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.trg_title_audience_viewers_keep_one();

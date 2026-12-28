-- A verdict may be on a title of a favourite's row, which no foreign key to one table reaches, so the trigger that
-- copies the run's time also refuses a title that is not of the run (SPEC §10.3). The row it was asked under stands if
-- it holds the title. Otherwise, as from the version before, it is a main row, and then the first by id
CREATE OR REPLACE FUNCTION public.trg_verdicts_fill_shown() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF NEW.run_id IS NOT NULL THEN
    SELECT r.created_at, i.row_id INTO NEW.run_at, NEW.row_id
    FROM (
      SELECT 0 AS place, row_id FROM public.recommendation_items WHERE run_id = NEW.run_id AND title_id = NEW.title_id
      UNION ALL
      SELECT 1, row_id FROM public.favourite_row_items WHERE run_id = NEW.run_id AND title_id = NEW.title_id
    ) i
    JOIN public.recommendation_runs r ON r.id = NEW.run_id
    ORDER BY i.row_id IS NOT DISTINCT FROM NEW.row_id DESC, i.place, i.row_id
    LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'title % is not in run %', NEW.title_id, NEW.run_id USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- The other half of what the foreign key did: an item that a verdict is on is neither changed nor deleted
CREATE FUNCTION public.trg_run_items_keep_judged() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.verdicts WHERE run_id = OLD.run_id AND title_id = OLD.title_id AND row_id = OLD.row_id) THEN
    RAISE EXCEPTION 'a verdict is on title % of run %', OLD.title_id, OLD.run_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_run_items_keep_judged
BEFORE DELETE OR UPDATE OF run_id, row_id, title_id ON public.recommendation_items
FOR EACH ROW EXECUTE FUNCTION public.trg_run_items_keep_judged();
--> statement-breakpoint
CREATE TRIGGER trg_run_items_keep_judged
BEFORE DELETE OR UPDATE OF run_id, row_id, title_id ON public.favourite_row_items
FOR EACH ROW EXECUTE FUNCTION public.trg_run_items_keep_judged();

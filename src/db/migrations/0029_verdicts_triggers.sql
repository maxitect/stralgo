-- A verdict's copy of its run's time and its item's row comes from the run alone (SPEC §10.3)
CREATE FUNCTION public.trg_verdicts_fill_shown() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF NEW.run_id IS NOT NULL THEN
    SELECT r.created_at, i.row_id INTO NEW.run_at, NEW.row_id
    FROM public.recommendation_items i
    JOIN public.recommendation_runs r ON r.id = i.run_id
    WHERE i.run_id = NEW.run_id AND i.title_id = NEW.title_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_verdicts_fill_shown
BEFORE INSERT ON public.verdicts
FOR EACH ROW EXECUTE FUNCTION public.trg_verdicts_fill_shown();
--> statement-breakpoint
-- Verdicts are a history: one is taken back by adding a row (SPEC §10.3)
CREATE FUNCTION public.trg_verdicts_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_verdicts_append_only
BEFORE UPDATE OR DELETE ON public.verdicts
FOR EACH ROW EXECUTE FUNCTION public.trg_verdicts_append_only();

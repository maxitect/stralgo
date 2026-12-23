-- The curator's history is append-only (SPEC §10.3)
CREATE FUNCTION public.trg_curator_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_curator_append_only
BEFORE UPDATE OR DELETE ON public.curator_runs
FOR EACH ROW EXECUTE FUNCTION public.trg_curator_append_only();
--> statement-breakpoint
CREATE TRIGGER trg_curator_append_only
BEFORE UPDATE OR DELETE ON public.curator_picks
FOR EACH ROW EXECUTE FUNCTION public.trg_curator_append_only();
--> statement-breakpoint
CREATE TRIGGER trg_curator_append_only
BEFORE UPDATE OR DELETE ON public.curator_pick_sources
FOR EACH ROW EXECUTE FUNCTION public.trg_curator_append_only();

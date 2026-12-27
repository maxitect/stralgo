-- A comparison of two versions, its titles and its verdicts are histories (SPEC §10.3)
CREATE FUNCTION public.trg_versions_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_versions_append_only
BEFORE UPDATE OR DELETE ON public.version_runs
FOR EACH ROW EXECUTE FUNCTION public.trg_versions_append_only();
--> statement-breakpoint
CREATE TRIGGER trg_versions_append_only
BEFORE UPDATE OR DELETE ON public.version_titles
FOR EACH ROW EXECUTE FUNCTION public.trg_versions_append_only();
--> statement-breakpoint
CREATE TRIGGER trg_versions_append_only
BEFORE UPDATE OR DELETE ON public.version_verdicts
FOR EACH ROW EXECUTE FUNCTION public.trg_versions_append_only();

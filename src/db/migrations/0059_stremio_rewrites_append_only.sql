-- `sync` needs every change of stralgo's to read an item as the household left it (SPEC §4.4)
CREATE FUNCTION public.trg_stremio_rewrites_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_stremio_rewrites_append_only
BEFORE UPDATE OR DELETE ON public.stremio_rewrites
FOR EACH ROW EXECUTE FUNCTION public.trg_stremio_rewrites_append_only();

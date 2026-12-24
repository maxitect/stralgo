CREATE FUNCTION public.trg_impressions_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_impressions_append_only
BEFORE UPDATE OR DELETE ON public.impressions
FOR EACH ROW EXECUTE FUNCTION public.trg_impressions_append_only();

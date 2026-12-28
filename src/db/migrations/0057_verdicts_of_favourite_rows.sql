-- A verdict may be on a title of a favourite's row, which no foreign key to one table reaches, so the trigger that
-- copies the run's time and the item's row also refuses a title that is not of the run (SPEC §10.3)
CREATE OR REPLACE FUNCTION public.trg_verdicts_fill_shown() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF NEW.run_id IS NOT NULL THEN
    -- A title of a main row counts under that row
    SELECT r.created_at, i.row_id INTO NEW.run_at, NEW.row_id
    FROM (
      SELECT 0 AS place, row_id FROM public.recommendation_items WHERE run_id = NEW.run_id AND title_id = NEW.title_id
      UNION ALL
      SELECT 1, row_id FROM public.favourite_row_items WHERE run_id = NEW.run_id AND title_id = NEW.title_id
    ) i
    JOIN public.recommendation_runs r ON r.id = NEW.run_id
    ORDER BY i.place, i.row_id
    LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'title % is not in run %', NEW.title_id, NEW.run_id USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

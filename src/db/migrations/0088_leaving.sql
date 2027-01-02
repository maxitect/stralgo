-- SPEC §10.3: the one way past the guards of the append-only tables. A household's rows may go in the transaction that
-- removes it, which `households.leaving_in` names, and in no other. The app's role may not write that column
CREATE FUNCTION public.is_leaving(household integer) RETURNS boolean
LANGUAGE sql STABLE
SET search_path TO ''
AS $$
  SELECT EXISTS (SELECT FROM public.households h WHERE h.id = household AND h.leaving_in = pg_catalog.pg_current_xact_id_if_assigned());
$$;
--> statement-breakpoint
-- A household that was marked is gone at the end of the transaction, or nothing of it is: taking the mark off again does not
-- keep what was deleted under it
CREATE FUNCTION public.trg_households_leave_whole() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF EXISTS (SELECT FROM public.households WHERE id = NEW.id) THEN
    RAISE EXCEPTION 'household % was marked as leaving and was not removed', NEW.id USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_households_leave_whole
AFTER INSERT OR UPDATE OF leaving_in ON public.households
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (NEW.leaving_in IS NOT NULL) EXECUTE FUNCTION public.trg_households_leave_whole();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.reject_library_snapshot_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.is_leaving(OLD.household_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trg_taste_dossiers_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.is_leaving(OLD.household_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trg_curator_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.is_leaving(OLD.household_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trg_impressions_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.is_leaving(OLD.household_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trg_verdicts_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.is_leaving(OLD.household_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trg_versions_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.is_leaving(OLD.household_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trg_stremio_rewrites_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.is_leaving(OLD.household_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trg_learner_read_answers_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.is_leaving(OLD.household_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trg_learner_tests_finished_stays() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.state NOT IN ('done', 'stopped', 'failed') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND public.is_leaving(OLD.household_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trg_learner_test_rows_finished_stay() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  test_state public.learner_test_state;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF public.is_leaving(OLD.household_id) THEN
      RETURN OLD;
    END IF;
  END IF;
  -- Locked whatever its state, so that a test that is being finished is waited for
  SELECT state INTO test_state FROM public.learner_tests
    WHERE id = (CASE WHEN TG_OP = 'DELETE' THEN OLD.test_id ELSE NEW.test_id END)
    FOR SHARE;
  IF test_state IN ('done', 'stopped', 'failed') OR TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
-- No key says that a verdict points to the item, so no order of the tables would do
CREATE OR REPLACE FUNCTION public.trg_run_items_keep_judged() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF public.is_leaving(OLD.household_id) THEN
      RETURN OLD;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.verdicts WHERE run_id = OLD.run_id AND title_id = OLD.title_id AND row_id = OLD.row_id) THEN
    RAISE EXCEPTION 'a verdict is on title % of run %', OLD.title_id, OLD.run_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

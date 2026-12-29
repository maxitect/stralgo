-- A test of a learner is a history once it is finished, and so is what it read (SPEC §10.3)
CREATE FUNCTION public.trg_learner_tests_finished_stays() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.state NOT IN ('done', 'stopped', 'failed') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_learner_tests_finished_stays
BEFORE UPDATE OR DELETE ON public.learner_tests
FOR EACH ROW EXECUTE FUNCTION public.trg_learner_tests_finished_stays();
--> statement-breakpoint
-- The rows of an unfinished test may be taken back, which is what a stop and a failure do
CREATE FUNCTION public.trg_learner_test_rows_finished_stay() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  test_state public.learner_test_state;
BEGIN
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
CREATE TRIGGER trg_learner_test_rows_finished_stay
BEFORE INSERT OR UPDATE OR DELETE ON public.learner_test_parts
FOR EACH ROW EXECUTE FUNCTION public.trg_learner_test_rows_finished_stay();
--> statement-breakpoint
CREATE TRIGGER trg_learner_test_rows_finished_stay
BEFORE INSERT OR UPDATE OR DELETE ON public.learner_test_figures
FOR EACH ROW EXECUTE FUNCTION public.trg_learner_test_rows_finished_stay();
--> statement-breakpoint
CREATE TRIGGER trg_learner_test_rows_finished_stay
BEFORE INSERT OR UPDATE OR DELETE ON public.learner_test_points
FOR EACH ROW EXECUTE FUNCTION public.trg_learner_test_rows_finished_stay();
--> statement-breakpoint
CREATE FUNCTION public.trg_learner_read_answers_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_learner_read_answers_append_only
BEFORE UPDATE OR DELETE ON public.learner_read_answers
FOR EACH ROW EXECUTE FUNCTION public.trg_learner_read_answers_append_only();

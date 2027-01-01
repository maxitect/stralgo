-- SPEC §10.3: what `job system-admin`, the environment and the instance's settings hang on
CREATE FUNCTION public.trg_households_keep_first() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF OLD.id = 1 AND (TG_OP = 'DELETE' OR NEW.id <> 1) THEN
    RAISE EXCEPTION 'the first household stays' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_households_keep_first
BEFORE DELETE OR UPDATE OF id ON public.households
FOR EACH ROW EXECUTE FUNCTION public.trg_households_keep_first();
--> statement-breakpoint
-- `sessions` is the sign-in library's and has no household, so that no composite key reaches it
CREATE FUNCTION public.trg_push_subscriptions_same_household() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM public.sessions s JOIN public.users u ON u.id = s.user_id
    WHERE s.id = NEW.session_id AND u.household_id = NEW.household_id
  ) THEN
    RAISE EXCEPTION 'the session is not of household %', NEW.household_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_push_subscriptions_same_household
BEFORE INSERT OR UPDATE OF session_id, household_id ON public.push_subscriptions
FOR EACH ROW EXECUTE FUNCTION public.trg_push_subscriptions_same_household();
--> statement-breakpoint
-- A view runs as its owner, past the policies, unless it says otherwise
ALTER VIEW public.favourite_people SET (security_invoker = true);
--> statement-breakpoint
-- The audience is the household's own. The policies do not hold on the connections that go past them
CREATE OR REPLACE FUNCTION public.trg_title_audiences_require_viewer() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  of_nobody boolean;
  named boolean;
BEGIN
  -- Lock the audience, so that two transactions cannot each remove what the other counts on
  SELECT nobody INTO of_nobody FROM public.title_audiences
    WHERE household_id = NEW.household_id AND title_id = NEW.title_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  named := EXISTS (SELECT FROM public.title_audience_viewers WHERE household_id = NEW.household_id AND title_id = NEW.title_id);
  IF of_nobody AND named THEN
    RAISE EXCEPTION 'an audience of nobody names no viewer' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT of_nobody AND NOT named THEN
    RAISE EXCEPTION 'an audience needs at least one viewer' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trg_title_audience_viewers_keep_one() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  of_nobody boolean;
BEGIN
  -- Finds nothing when the audience went in the same transaction
  SELECT nobody INTO of_nobody FROM public.title_audiences
    WHERE household_id = OLD.household_id AND title_id = OLD.title_id FOR NO KEY UPDATE;
  IF FOUND AND NOT of_nobody
    AND NOT EXISTS (SELECT FROM public.title_audience_viewers WHERE household_id = OLD.household_id AND title_id = OLD.title_id) THEN
    RAISE EXCEPTION 'an audience needs at least one viewer' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trg_title_audience_viewers_not_of_nobody() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  of_nobody boolean;
BEGIN
  SELECT nobody INTO of_nobody FROM public.title_audiences
    WHERE household_id = NEW.household_id AND title_id = NEW.title_id FOR NO KEY UPDATE;
  -- The row may be gone again by commit
  IF of_nobody AND EXISTS (SELECT FROM public.title_audience_viewers WHERE household_id = NEW.household_id AND title_id = NEW.title_id) THEN
    RAISE EXCEPTION 'an audience of nobody names no viewer' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
-- The household is a part of who is named, so a change of it alone is looked at too
DROP TRIGGER trg_title_audiences_require_viewer ON public.title_audiences;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_title_audiences_require_viewer
AFTER INSERT OR UPDATE OF title_id, nobody, household_id ON public.title_audiences
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.trg_title_audiences_require_viewer();
--> statement-breakpoint
DROP TRIGGER trg_title_audience_viewers_not_of_nobody ON public.title_audience_viewers;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_title_audience_viewers_not_of_nobody
AFTER INSERT OR UPDATE OF title_id, household_id ON public.title_audience_viewers
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.trg_title_audience_viewers_not_of_nobody();

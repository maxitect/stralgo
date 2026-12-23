-- 0006 to 0008 are one change. The migrator applies all pending files in one transaction, so a failed check here or
-- a failed reload in 0008 leaves the database as it was, and the temporary tables below reach 0008.
-- The locks are the strongest that 0007 needs, and in the order `sync` takes its own: a job of the previous version
-- that is mid-transaction finishes first, instead of deadlocking.
LOCK TABLE public.library_items, public.titles, public.title_sources, public.library_snapshots,
  public.title_audiences, public.job_runs IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
-- `library_items` becomes a view in 0007, which must show exactly what the table holds
DO $$
BEGIN
  IF EXISTS (
    WITH latest AS (
      SELECT DISTINCT ON (title_id) title_id, name, stremio_type, removed, temp, ctime, mtime, last_watched,
        time_watched, time_offset, duration, overall_time_watched, times_watched, flagged_watched, video_id, watched
      FROM public.library_snapshots
      ORDER BY title_id, captured_at DESC, id DESC
    ), stored AS (
      SELECT title_id, name, stremio_type, removed, temp, ctime, mtime, last_watched,
        time_watched, time_offset, duration, overall_time_watched, times_watched, flagged_watched, video_id, watched
      FROM public.library_items
    )
    (SELECT * FROM stored EXCEPT SELECT * FROM latest)
    UNION ALL
    (SELECT * FROM latest EXCEPT SELECT * FROM stored)
  ) THEN
    RAISE EXCEPTION 'library_items differs from the latest library_snapshots: nothing was changed'
      USING ERRCODE = 'data_exception';
  END IF;

  IF EXISTS (
    SELECT FROM public.title_audiences
    GROUP BY title_id
    HAVING count(DISTINCT (source, confidence, decided_at)) > 1
  ) THEN
    RAISE EXCEPTION 'title_audiences rows of one title disagree: nothing was changed'
      USING ERRCODE = 'data_exception';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE TEMPORARY TABLE old_audiences ON COMMIT DROP AS SELECT * FROM public.title_audiences;
--> statement-breakpoint
CREATE TEMPORARY TABLE old_episode_counts ON COMMIT DROP AS
  SELECT id, episodes_added, episodes_updated FROM public.job_runs;
--> statement-breakpoint
-- So that 0007 can make the title the primary key
DELETE FROM public.title_audiences;

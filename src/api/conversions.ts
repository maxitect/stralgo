import { and, asc, countDistinct, count, desc, eq, gte, like, lt, or, sql } from 'drizzle-orm';
import type { HouseholdDb } from '../db/index.js';
import { impressions, librarySnapshots } from '../db/schema/index.js';
import { shelfRowId } from '../engine/shelves.js';

const WEEKS = 12;
const TRAILING_WEEKS = 4;
// SPEC §9.3: at least one in three
const TARGET_ONE_IN = 3;

export type Tally = { started: number; shownFirst: number };

export const reachesTarget = ({ started, shownFirst }: Tally) => started > 0 && shownFirst * TARGET_ONE_IN >= started;

/**
 * Conversions and the live measure over the last weeks, newest first (SPEC §8.3, §9.3). Weeks start on Monday in the
 * time zone, and one is named by that day.
 */
export async function conversionStats(db: HouseholdDb, timeZone: string, now: Date) {
  const weekOf = (localTime: ReturnType<typeof sql>) => sql<string>`date_trunc('week', ${localTime})::date::text`;
  const { rows: weekRows } = await db.execute<{ week: string }>(sql`
    select (date_trunc('week', ${now.toISOString()}::timestamptz at time zone ${timeZone}) - make_interval(weeks => n))::date::text as week
    from generate_series(0, ${WEEKS - 1}::int) as n order by n`);
  const weeks = weekRows.map(({ week }) => week);
  const since = weeks.at(-1)!;

  const snapshot = librarySnapshots;
  // Each title's first snapshot with a play. `lastWatched` is set on titles never played, so it proves none. A play
  // shows in the counters, or for a series in a bitfield anchored on a regular episode, which needs no decoding.
  // `timesWatched` alone is a mark by hand, which is no play
  const played = db.$with('played').as(
    db
      .selectDistinctOn([snapshot.titleId], {
        titleId: snapshot.titleId,
        playedAt: sql<Date>`coalesce(${snapshot.lastWatched}, ${snapshot.mtime})`.as('played_at'),
      })
      .from(snapshot)
      .where(
        or(
          sql`greatest(${snapshot.timeWatched}, ${snapshot.timeOffset}, ${snapshot.overallTimeWatched}, ${snapshot.flaggedWatched}) > 0`,
          and(eq(snapshot.stremioType, 'series'), sql`${snapshot.watched} ~ '^tt[0-9]+:[1-9][0-9]*:[0-9]+:[0-9]+:'`),
        ),
      )
      .orderBy(snapshot.titleId, asc(snapshot.capturedAt), asc(snapshot.id)),
  );
  // The impression each opened title is credited to: the last one before its first play. Of one day's, a main row's goes
  // before a favourite's: a home board loads them all at once
  const credited = db.$with('credited').as(
    db
      .selectDistinctOn([impressions.titleId], {
        titleId: impressions.titleId,
        rowId: impressions.rowId,
        shownOn: impressions.shownOn,
      })
      .from(impressions)
      .innerJoin(played, and(eq(played.titleId, impressions.titleId), lt(impressions.createdAt, played.playedAt)))
      .orderBy(
        impressions.titleId,
        desc(impressions.shownOn),
        asc(like(impressions.rowId, shelfRowId('%'))),
        desc(impressions.createdAt),
        asc(impressions.rowId),
      ),
  );

  const byRow = await db
    .with(played, credited)
    .select({
      week: weekOf(sql`${impressions.shownOn}::timestamp`),
      rowId: impressions.rowId,
      shown: countDistinct(impressions.titleId),
      opened: count(credited.titleId),
    })
    .from(impressions)
    // The whole key of `impressions`, so an opened title matches one impression
    .leftJoin(
      credited,
      and(
        eq(credited.titleId, impressions.titleId),
        eq(credited.rowId, impressions.rowId),
        eq(credited.shownOn, impressions.shownOn),
      ),
    )
    .where(gte(impressions.shownOn, since))
    .groupBy(sql`1`, impressions.rowId);

  const playedLocal = sql`${played.playedAt} at time zone ${timeZone}`;
  const starts = await db
    .with(played, credited)
    .select({ week: weekOf(playedLocal), started: count(), shownFirst: count(credited.titleId) })
    .from(played)
    .leftJoin(credited, eq(credited.titleId, played.titleId))
    .where(gte(sql`${playedLocal}`, sql`${since}::timestamp`))
    .groupBy(sql`1`);

  const measure = weeks.map((week) => {
    const found = starts.find((one) => one.week === week);
    return { week, started: found?.started ?? 0, shownFirst: found?.shownFirst ?? 0 };
  });
  const trailing = measure.slice(0, TRAILING_WEEKS).reduce<Tally>(
    (sum, { started, shownFirst }) => ({ started: sum.started + started, shownFirst: sum.shownFirst + shownFirst }),
    { started: 0, shownFirst: 0 },
  );
  return { weeks, byRow, measure, trailing };
}

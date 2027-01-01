import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { HouseholdDb } from './index.js';
import { favouriteRowItems, recommendationItems, titles, verdicts } from './schema/index.js';

/** Adds one verdict, or its undoing. The same one sent again adds nothing. */
export async function addVerdict(db: HouseholdDb, row: typeof verdicts.$inferInsert): Promise<boolean> {
  const written = await db.insert(verdicts).values(row).onConflictDoNothing().returning({ id: verdicts.id });
  return written.length > 0;
}

/** What the same person last said of the card up to the time: null where they took it back. */
export async function lastVerdict(
  { viewerId, titleId, runId, givenBy, answeredAt }: Pick<typeof verdicts.$inferSelect, 'viewerId' | 'titleId' | 'givenBy' | 'answeredAt'> & { runId: number },
  db: HouseholdDb,
) {
  const [last] = await db
    .select({ verdict: verdicts.verdict })
    .from(verdicts)
    .where(
      and(
        eq(verdicts.viewerId, viewerId),
        eq(verdicts.titleId, titleId),
        eq(verdicts.runId, runId),
        givenBy ? eq(verdicts.givenBy, givenBy) : isNull(verdicts.givenBy),
        lte(verdicts.answeredAt, answeredAt),
      ),
    )
    .orderBy(desc(verdicts.answeredAt), desc(verdicts.id))
    .limit(1);
  return last?.verdict;
}

// Of a viewer's rows on one title in one run, a verdict of their own that they did not take back goes before one given
// for them (SPEC §8.3), and then the one tapped last counts
const standsAsOwn = sql`(${verdicts.givenBy} is null and ${verdicts.verdict} is not null and not exists (
  select 1 from ${verdicts} later
  where later.viewer_id = ${verdicts.viewerId} and later.title_id = ${verdicts.titleId} and later.run_at = ${verdicts.runAt}
    and later.given_by is null and (later.answered_at, later.id) > (${verdicts.answeredAt}, ${verdicts.id})))`;
const latestKey = [verdicts.viewerId, verdicts.titleId, verdicts.runAt] as const;
const latestFirst = [...latestKey.map((column) => asc(column)), desc(standsAsOwn), desc(verdicts.answeredAt), desc(verdicts.id)];

/** The viewer's standing verdicts, or undoings, of the run or tapped since the time. */
export const readRecentVerdicts = (db: HouseholdDb, viewerId: number, runId: number, since: Date) =>
  db
    .selectDistinctOn([...latestKey], {
      titleId: verdicts.titleId,
      runId: verdicts.runId,
      verdict: verdicts.verdict,
      answeredAt: verdicts.answeredAt,
    })
    .from(verdicts)
    .where(and(eq(verdicts.viewerId, viewerId), or(eq(verdicts.runId, runId), gte(verdicts.answeredAt, since))))
    .orderBy(...latestFirst);

/** The titles the viewer has a standing verdict `seen` on, which they are not asked about again (SPEC §9.5). */
export async function readSeenTitles(db: HouseholdDb, viewerId: number): Promise<string[]> {
  const rows = await db
    .selectDistinctOn([...latestKey], { titleId: verdicts.titleId, verdict: verdicts.verdict })
    .from(verdicts)
    .where(eq(verdicts.viewerId, viewerId))
    .orderBy(...latestFirst);
  return rows.flatMap((row) => (row.verdict === 'seen' ? [row.titleId] : []));
}

// The rows of a run, main and favourites', in one table's shape
const ITEMS = [recommendationItems, favouriteRowItems] as const;

/** The run's items in the given rows, with what a card shows of each, the main rows' first. */
export const readRunCards = async (db: HouseholdDb, runId: number, rowIds: string[]) =>
  (
    await Promise.all(
      ITEMS.map((items) =>
        db
          .select({
            titleId: items.titleId,
            rowId: items.rowId,
            reason: items.reason,
            name: titles.name,
            type: titles.type,
            releaseDate: titles.releaseDate,
          })
          .from(items)
          .innerJoin(titles, eq(titles.imdbId, items.titleId))
          .where(and(eq(items.runId, runId), inArray(items.rowId, rowIds)))
          .orderBy(asc(items.rowId), asc(items.rank)),
      ),
    )
  ).flat();

/** Those of the given rows that hold the title in the run, the main ones first. */
export const readRowsOf = async (db: HouseholdDb, runId: number, titleId: string, rowIds: string[]) =>
  (
    await Promise.all(
      ITEMS.map((items) =>
        db
          .select({ rowId: items.rowId })
          .from(items)
          .where(and(eq(items.runId, runId), eq(items.titleId, titleId), inArray(items.rowId, rowIds)))
          .orderBy(asc(items.rowId)),
      ),
    )
  )
    .flat()
    .map(({ rowId }) => rowId);

/** Every row of the history, for the export. */
export const readVerdictHistory = (db: HouseholdDb) =>
  db.select().from(verdicts).orderBy(asc(verdicts.answeredAt), asc(verdicts.id));

/** Each viewer's verdict on each title and run that was not taken back. */
export async function readStandingVerdicts(db: HouseholdDb) {
  const rows = await db
    .selectDistinctOn([...latestKey])
    .from(verdicts)
    .orderBy(...latestFirst);
  return rows.flatMap((row) => (row.verdict ? [{ ...row, verdict: row.verdict }] : []));
}

/** Per week of the run and per row, the standing verdicts of everyone, from the Monday given on (SPEC §9.5). */
export async function weeklyVerdicts(db: HouseholdDb, timeZone: string, since: string) {
  const { rows } = await db.execute<{ week: string; row_id: string; verdicts: number; yes: number; unknown: number; seen: number }>(sql`
    select date_trunc('week', run_at at time zone ${timeZone})::date::text as week, row_id,
      count(*)::int as verdicts,
      count(*) filter (where verdict = 'yes')::int as yes,
      count(*) filter (where verdict = 'unknown')::int as unknown,
      count(*) filter (where verdict = 'seen')::int as seen
    from (
      select distinct on (viewer_id, title_id, run_at) run_at, row_id, verdict
      from ${verdicts}
      order by viewer_id, title_id, run_at, ${standsAsOwn} desc, answered_at desc, id desc
    ) latest
    where verdict is not null and run_at at time zone ${timeZone} >= ${since}::timestamp
    group by 1, 2
    order by 1 desc, 2`);
  return rows.map(({ row_id: rowId, ...rest }) => ({ rowId, ...rest }));
}

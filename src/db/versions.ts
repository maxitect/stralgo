import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { HouseholdDb } from './index.js';
import { titles, versionRuns, versionTitles, versionVerdicts } from './schema/index.js';

/** Writes one comparison with its titles. */
export async function addVersionRun(
  db: HouseholdDb,
  version: (typeof versionRuns.$inferInsert)['version'],
  found: Omit<typeof versionTitles.$inferInsert, 'versionRunId'>[],
): Promise<void> {
  await db.transaction(async (tx) => {
    const [run] = await tx.insert(versionRuns).values({ version }).returning();
    if (found.length) await tx.insert(versionTitles).values(found.map((one) => ({ ...one, versionRunId: run!.id })));
  });
}

/** The comparison whose titles are asked about: the latest, whichever version it compares. */
export async function latestVersionRun(db: HouseholdDb): Promise<typeof versionRuns.$inferSelect | undefined> {
  const [run] = await db.select().from(versionRuns).orderBy(desc(versionRuns.id)).limit(1);
  return run;
}

/** The comparison's titles for a viewer, with what a card shows of each. It does not read which side held one. */
export const readVersionCards = (db: HouseholdDb, versionRunId: number, viewerId: number) =>
  db
    .select({
      titleId: versionTitles.titleId,
      name: titles.name,
      type: titles.type,
      releaseDate: titles.releaseDate,
    })
    .from(versionTitles)
    .innerJoin(titles, eq(titles.imdbId, versionTitles.titleId))
    .where(and(eq(versionTitles.versionRunId, versionRunId), eq(versionTitles.viewerId, viewerId)));

export async function isVersionTitle(db: HouseholdDb, versionRunId: number, viewerId: number, titleId: string): Promise<boolean> {
  const found = await db
    .select({ titleId: versionTitles.titleId })
    .from(versionTitles)
    .where(
      and(
        eq(versionTitles.versionRunId, versionRunId),
        eq(versionTitles.viewerId, viewerId),
        eq(versionTitles.titleId, titleId),
      ),
    );
  return found.length > 0;
}

/** Adds one verdict, or its undoing. The same one sent again adds nothing. */
export async function addVersionVerdict(
  db: HouseholdDb,
  row: typeof versionVerdicts.$inferInsert,
): Promise<boolean> {
  const written = await db.insert(versionVerdicts).values(row).onConflictDoNothing().returning({ id: versionVerdicts.id });
  return written.length > 0;
}

/** As `lastVerdict`, of a card of a comparison. */
export async function lastVersionVerdict(
  { viewerId, titleId, versionRunId, givenBy, answeredAt }: Pick<
    typeof versionVerdicts.$inferSelect,
    'viewerId' | 'titleId' | 'versionRunId' | 'givenBy' | 'answeredAt'
  >,
  db: HouseholdDb,
) {
  const [last] = await db
    .select({ verdict: versionVerdicts.verdict })
    .from(versionVerdicts)
    .where(
      and(
        eq(versionVerdicts.viewerId, viewerId),
        eq(versionVerdicts.titleId, titleId),
        eq(versionVerdicts.versionRunId, versionRunId),
        givenBy ? eq(versionVerdicts.givenBy, givenBy) : isNull(versionVerdicts.givenBy),
        lte(versionVerdicts.answeredAt, answeredAt),
      ),
    )
    .orderBy(desc(versionVerdicts.answeredAt), desc(versionVerdicts.id))
    .limit(1);
  return last?.verdict;
}

// As for the other verdicts: their own that they did not take back goes before one given for them
const standsAsOwn = sql`(${versionVerdicts.givenBy} is null and ${versionVerdicts.verdict} is not null and not exists (
  select 1 from ${versionVerdicts} later
  inner join ${versionRuns} of_later on of_later.id = later.version_run_id
  where later.viewer_id = ${versionVerdicts.viewerId} and later.title_id = ${versionVerdicts.titleId}
    and of_later.version = ${versionRuns.version}
    and later.given_by is null and (later.answered_at, later.id) > (${versionVerdicts.answeredAt}, ${versionVerdicts.id})))`;

/**
 * Of each viewer, version and title, the verdict tapped last, with the side that held the title in the comparison it
 * was given in. One that was taken back is left out.
 */
export async function readVersionAnswers(db: HouseholdDb, viewerIds: number[]) {
  const key = [versionVerdicts.viewerId, versionRuns.version, versionVerdicts.titleId] as const;
  const rows = await db
    .selectDistinctOn([...key], {
      viewerId: versionVerdicts.viewerId,
      version: versionRuns.version,
      titleId: versionVerdicts.titleId,
      side: versionTitles.side,
      verdict: versionVerdicts.verdict,
      answeredAt: versionVerdicts.answeredAt,
    })
    .from(versionVerdicts)
    .innerJoin(versionRuns, eq(versionRuns.id, versionVerdicts.versionRunId))
    .innerJoin(
      versionTitles,
      and(
        eq(versionTitles.versionRunId, versionVerdicts.versionRunId),
        eq(versionTitles.viewerId, versionVerdicts.viewerId),
        eq(versionTitles.titleId, versionVerdicts.titleId),
      ),
    )
    .where(inArray(versionVerdicts.viewerId, viewerIds))
    .orderBy(
      ...key.map((column) => asc(column)),
      desc(standsAsOwn),
      desc(versionVerdicts.answeredAt),
      desc(versionVerdicts.id),
    );
  return rows.flatMap((row) => (row.verdict ? [{ ...row, verdict: row.verdict }] : []));
}

/** The comparisons of a version, the latest first. */
export const versionRunsOf = (db: HouseholdDb, version: (typeof versionRuns.$inferSelect)['version']) =>
  db.select().from(versionRuns).where(eq(versionRuns.version, version)).orderBy(desc(versionRuns.id)).limit(1);

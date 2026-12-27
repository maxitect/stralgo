import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { getDb } from './index.js';
import { imdbRatings, titles, versionRuns, versionTitles, versionVerdicts } from './schema/index.js';

/** Writes one comparison with its titles. */
export async function addVersionRun(
  version: (typeof versionRuns.$inferInsert)['version'],
  found: Omit<typeof versionTitles.$inferInsert, 'versionRunId'>[],
): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [run] = await tx.insert(versionRuns).values({ version }).returning();
    if (found.length) await tx.insert(versionTitles).values(found.map((one) => ({ ...one, versionRunId: run!.id })));
  });
}

/** The comparison whose titles are asked about: the latest, whichever version it compares. */
export async function latestVersionRun(): Promise<typeof versionRuns.$inferSelect | undefined> {
  const [run] = await getDb().select().from(versionRuns).orderBy(desc(versionRuns.id)).limit(1);
  return run;
}

/** The comparison's titles for a viewer, with what a card shows of each. It does not read which side held one. */
export const readVersionCards = (versionRunId: number, viewerId: number) =>
  getDb()
    .select({
      titleId: versionTitles.titleId,
      name: titles.name,
      type: titles.type,
      releaseDate: titles.releaseDate,
      rating: imdbRatings.averageRating,
    })
    .from(versionTitles)
    .innerJoin(titles, eq(titles.imdbId, versionTitles.titleId))
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, versionTitles.titleId))
    .where(and(eq(versionTitles.versionRunId, versionRunId), eq(versionTitles.viewerId, viewerId)));

export async function isVersionTitle(versionRunId: number, viewerId: number, titleId: string): Promise<boolean> {
  const found = await getDb()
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
export async function addVersionVerdict(row: typeof versionVerdicts.$inferInsert): Promise<void> {
  await getDb().insert(versionVerdicts).values(row).onConflictDoNothing();
}

/**
 * Of each viewer, version and title, the verdict tapped last, with the side that held the title in the comparison it
 * was given in. One that was taken back is left out.
 */
export async function readVersionAnswers(viewerIds: number[]) {
  const key = [versionVerdicts.viewerId, versionRuns.version, versionVerdicts.titleId] as const;
  const rows = await getDb()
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
    .orderBy(...key.map((column) => asc(column)), desc(versionVerdicts.answeredAt), desc(versionVerdicts.id));
  return rows.flatMap((row) => (row.verdict ? [{ ...row, verdict: row.verdict }] : []));
}

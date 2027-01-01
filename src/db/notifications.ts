import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { HouseholdDb } from './index.js';
import { latestSucceededRun } from './latest-run.js';
import {
  curatorPicks,
  curatorRuns,
  homeRows,
  picksNotices,
  recommendationItems,
  recommendationRuns,
  stremioNotices,
  tasteNotices,
  titleAudiences,
  titleNotices,
  titles,
  users,
} from './schema/index.js';

export type Notice =
  | ({ kind: 'title' } & Pick<typeof titleNotices.$inferSelect, 'titleId' | 'question'>)
  | ({ kind: 'picks' } & Pick<typeof picksNotices.$inferSelect, 'runId'>)
  | ({ kind: 'tastes' } & Pick<typeof tasteNotices.$inferSelect, 'changedOn'>)
  /** That ratings now go to Stremio. There is one, and it is the admin's. */
  | { kind: 'stremio' };

/** The moment an account's notification centre starts from: what was watched before it is not there. */
export async function notificationsFrom(db: HouseholdDb, userId: string): Promise<Date> {
  const [user] = await db.select({ from: users.notificationsFrom }).from(users).where(eq(users.id, userId));
  return user!.from;
}

/** What the account has read, and what of it was cleared. */
export async function readNotices(db: HouseholdDb, userId: string): Promise<(Notice & { clearedAt: Date | null })[]> {
  return [
    ...(await db.select().from(titleNotices).where(eq(titleNotices.userId, userId))).map((row) => ({ kind: 'title' as const, ...row })),
    ...(await db.select().from(picksNotices).where(eq(picksNotices.userId, userId))).map((row) => ({ kind: 'picks' as const, ...row })),
    ...(await db.select().from(tasteNotices).where(eq(tasteNotices.userId, userId))).map((row) => ({ kind: 'tastes' as const, ...row })),
    ...(await db.select().from(stremioNotices).where(eq(stremioNotices.userId, userId))).map((row) => ({ kind: 'stremio' as const, ...row })),
  ];
}

/** Marks items as read, or as cleared, for one account. One read before keeps its first time. */
export async function writeNotices(db: HouseholdDb, userId: string, notices: Notice[], cleared: boolean) {
  // One moment for both columns
  const set = { userId, clearedAt: cleared ? sql`now()` : null };
  await db.transaction(async (tx) => {
    for (const notice of notices) {
      const insert =
        notice.kind === 'title'
          ? tx.insert(titleNotices).values({ ...set, titleId: notice.titleId, question: notice.question })
          : notice.kind === 'picks'
            ? tx.insert(picksNotices).values({ ...set, runId: notice.runId })
            : notice.kind === 'stremio'
              ? tx.insert(stremioNotices).values(set)
              : tx.insert(tasteNotices).values({ ...set, changedOn: notice.changedOn });
      if (!cleared) {
        await insert.onConflictDoNothing();
        continue;
      }
      const target =
        notice.kind === 'title'
          ? [titleNotices.userId, titleNotices.titleId, titleNotices.question]
          : notice.kind === 'picks'
            ? [picksNotices.userId, picksNotices.runId]
            : notice.kind === 'stremio'
              ? [stremioNotices.userId]
              : [tasteNotices.userId, tasteNotices.changedOn];
      await insert.onConflictDoUpdate({ target, set: { clearedAt: sql`excluded.cleared_at` } });
    }
  });
}

/** When the household answered who watched each title. */
export async function readDecisions(db: HouseholdDb, titleIds: string[]) {
  const found = await db
    .select({ titleId: titleAudiences.titleId, at: titleAudiences.decidedAt })
    .from(titleAudiences)
    .where(inArray(titleAudiences.titleId, titleIds));
  return new Map(found.map(({ titleId, at }) => [titleId, at]));
}

/** When the household said that nobody watched each of the titles. */
export async function readNobodySince(db: HouseholdDb, titleIds: string[]) {
  const found = await db
    .select({ titleId: titleAudiences.titleId, at: titleAudiences.decidedAt })
    .from(titleAudiences)
    .where(and(eq(titleAudiences.nobody, true), inArray(titleAudiences.titleId, titleIds)));
  return new Map(found.map(({ titleId, at }) => [titleId, at]));
}

/**
 * The picks on the home board that the latest curator run in it made, by rank, and when they first got there. Undefined
 * when there are none.
 */
export async function shownPicks(db: HouseholdDb) {
  const run = await latestSucceededRun(db);
  // A row that is off is not on the home board (SPEC §8.3)
  if (!run || (await db.$count(homeRows, and(eq(homeRows.rowId, 'picks'), eq(homeRows.shown, false))))) return undefined;
  const [curated] = await db
    .select({ id: curatorRuns.id, finishedAt: curatorRuns.finishedAt })
    .from(curatorRuns)
    .where(and(eq(curatorRuns.status, 'succeeded'), lte(curatorRuns.finishedAt, run.createdAt)))
    .orderBy(desc(curatorRuns.startedAt), desc(curatorRuns.id))
    .limit(1);
  if (!curated) return undefined;
  const items = await db
    .select({ titleId: titles.imdbId, name: titles.name })
    .from(recommendationItems)
    .innerJoin(titles, eq(titles.imdbId, recommendationItems.titleId))
    .innerJoin(
      curatorPicks,
      and(eq(curatorPicks.runId, curated.id), eq(curatorPicks.outcome, 'valid'), eq(curatorPicks.titleId, recommendationItems.titleId)),
    )
    .where(and(eq(recommendationItems.runId, run.id), eq(recommendationItems.rowId, 'picks')))
    .orderBy(asc(recommendationItems.rank));
  if (!items.length) return undefined;
  const [first] = await db
    .select({ at: recommendationRuns.createdAt })
    .from(recommendationRuns)
    .where(and(eq(recommendationRuns.outcome, 'succeeded'), gte(recommendationRuns.createdAt, curated.finishedAt)))
    .orderBy(asc(recommendationRuns.createdAt))
    .limit(1);
  return { runId: curated.id, at: first!.at, titles: items };
}

import { and, count, desc, eq, gt, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import type { HouseholdDb } from './index.js';
import {
  companyTastes,
  conceptTastes,
  dossierRefreshes,
  keywordTastes,
  networkTastes,
  opinionsAskedAgain,
  personTastes,
  tasteDossiers,
  tastesAskedAgain,
  titleOpinions,
} from './schema/index.js';

type Attempt = typeof dossierRefreshes.$inferSelect;

const subject = (viewerId: Attempt['viewerId']) =>
  viewerId === null ? isNull(dossierRefreshes.viewerId) : eq(dossierRefreshes.viewerId, viewerId);

/** The latest attempt on one subject. */
export async function latestAttempt(db: HouseholdDb, viewerId: Attempt['viewerId']): Promise<Attempt | undefined> {
  const [latest] = await db
    .select()
    .from(dossierRefreshes)
    .where(subject(viewerId))
    .orderBy(desc(dossierRefreshes.startedAt), desc(dossierRefreshes.id))
    .limit(1);
  return latest;
}

/** An attempt whose reply has not come back yet, or nothing. */
export async function openAttempt(db: HouseholdDb, id: Attempt['id']): Promise<Attempt | undefined> {
  const [found] = await db.select().from(dossierRefreshes).where(and(eq(dossierRefreshes.id, id), isNull(dossierRefreshes.finishedAt)));
  return found;
}

export async function startAttempt(db: HouseholdDb, viewerId: Attempt['viewerId'], startedAt: Date, provider: Attempt['provider'] = 'api'): Promise<number> {
  const [row] = await db.insert(dossierRefreshes).values({ viewerId, startedAt, provider }).returning({ id: dossierRefreshes.id });
  return row!.id;
}

export async function finishAttempt(db: HouseholdDb, id: number, end: Pick<Attempt, 'error' | 'inputTokens' | 'outputTokens'>) {
  await db
    .update(dossierRefreshes)
    .set({ ...end, finishedAt: sql`now()` })
    .where(eq(dossierRefreshes.id, id));
}

type Answers = typeof personTastes | typeof conceptTastes | typeof companyTastes | typeof networkTastes | typeof keywordTastes;

/**
 * Whether a taste was given since, or changed on looking at it again, which leaves its date. Kept, it is one of those
 * that are asked about again still.
 */
const tasteSince = (table: Answers, since: Date) =>
  or(gt(table.answeredAt, since), and(gt(table.confirmedAt, since), notInArray(table.answer, [...tastesAskedAgain])));

/**
 * The answers of these viewers given or changed since the subject's latest version was written: on titles (a skip says
 * nothing), people, genres and themes. An answer taken back is not counted.
 */
export async function changedAnswers(db: HouseholdDb, viewerIds: number[], viewerId: Attempt['viewerId']): Promise<number> {
  const [latest] = await db
    .select({ createdAt: tasteDossiers.createdAt })
    .from(tasteDossiers)
    .where(viewerId === null ? isNull(tasteDossiers.viewerId) : eq(tasteDossiers.viewerId, viewerId))
    .orderBy(desc(tasteDossiers.version))
    .limit(1);
  const since = latest?.createdAt ?? new Date(0);
  const counted = [
    await db
      .select({ count: count() })
      .from(titleOpinions)
      .where(
        and(
          inArray(titleOpinions.viewerId, viewerIds),
          ne(titleOpinions.opinion, 'skip'),
          or(
            gt(titleOpinions.updatedAt, since),
            and(gt(titleOpinions.confirmedAt, since), notInArray(titleOpinions.opinion, [...opinionsAskedAgain])),
          ),
        ),
      ),
    await db
      .select({ count: count() })
      .from(personTastes)
      .where(and(inArray(personTastes.viewerId, viewerIds), tasteSince(personTastes, since), ne(personTastes.answer, 'skip'))),
    await db
      .select({ count: count() })
      .from(conceptTastes)
      .where(
        and(inArray(conceptTastes.viewerId, viewerIds), tasteSince(conceptTastes, since), ne(conceptTastes.answer, 'skip')),
      ),
    await db
      .select({ count: count() })
      .from(companyTastes)
      .where(
        and(inArray(companyTastes.viewerId, viewerIds), tasteSince(companyTastes, since), ne(companyTastes.answer, 'skip')),
      ),
    await db
      .select({ count: count() })
      .from(networkTastes)
      .where(
        and(inArray(networkTastes.viewerId, viewerIds), tasteSince(networkTastes, since), ne(networkTastes.answer, 'skip')),
      ),
    await db
      .select({ count: count() })
      .from(keywordTastes)
      .where(
        and(inArray(keywordTastes.viewerId, viewerIds), tasteSince(keywordTastes, since), ne(keywordTastes.answer, 'skip')),
      ),
  ];
  return counted.reduce((total, [row]) => total + row!.count, 0);
}

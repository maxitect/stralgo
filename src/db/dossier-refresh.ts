import { and, count, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { getDb } from './index.js';
import { companyTastes, conceptTastes, dossierRefreshes, networkTastes, personTastes, tasteDossiers, titleOpinions } from './schema/index.js';

type Attempt = typeof dossierRefreshes.$inferSelect;

const subject = (viewerId: Attempt['viewerId']) =>
  viewerId === null ? isNull(dossierRefreshes.viewerId) : eq(dossierRefreshes.viewerId, viewerId);

/** The latest attempt on one subject. */
export async function latestAttempt(viewerId: Attempt['viewerId']): Promise<Attempt | undefined> {
  const [latest] = await getDb()
    .select()
    .from(dossierRefreshes)
    .where(subject(viewerId))
    .orderBy(desc(dossierRefreshes.startedAt), desc(dossierRefreshes.id))
    .limit(1);
  return latest;
}

export async function startAttempt(viewerId: Attempt['viewerId'], startedAt: Date): Promise<number> {
  const [row] = await getDb().insert(dossierRefreshes).values({ viewerId, startedAt }).returning({ id: dossierRefreshes.id });
  return row!.id;
}

export async function finishAttempt(id: number, end: Pick<Attempt, 'error' | 'inputTokens' | 'outputTokens'>) {
  await getDb()
    .update(dossierRefreshes)
    .set({ ...end, finishedAt: sql`now()` })
    .where(eq(dossierRefreshes.id, id));
}

/**
 * The answers of these viewers given or changed since the subject's latest version was written: on titles (a skip says
 * nothing), people, genres and themes. An answer taken back is not counted.
 */
export async function changedAnswers(viewerIds: number[], viewerId: Attempt['viewerId']): Promise<number> {
  const db = getDb();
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
        and(inArray(titleOpinions.viewerId, viewerIds), gt(titleOpinions.updatedAt, since), ne(titleOpinions.opinion, 'skip')),
      ),
    await db
      .select({ count: count() })
      .from(personTastes)
      .where(and(inArray(personTastes.viewerId, viewerIds), gt(personTastes.answeredAt, since), ne(personTastes.answer, 'skip'))),
    await db
      .select({ count: count() })
      .from(conceptTastes)
      .where(
        and(inArray(conceptTastes.viewerId, viewerIds), gt(conceptTastes.answeredAt, since), ne(conceptTastes.answer, 'skip')),
      ),
    await db
      .select({ count: count() })
      .from(companyTastes)
      .where(
        and(inArray(companyTastes.viewerId, viewerIds), gt(companyTastes.answeredAt, since), ne(companyTastes.answer, 'skip')),
      ),
    await db
      .select({ count: count() })
      .from(networkTastes)
      .where(
        and(inArray(networkTastes.viewerId, viewerIds), gt(networkTastes.answeredAt, since), ne(networkTastes.answer, 'skip')),
      ),
  ];
  return counted.reduce((total, [row]) => total + row!.count, 0);
}

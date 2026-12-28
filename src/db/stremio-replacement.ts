import { and, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from './index.js';
import {
  externalWatches,
  stremioDecisions,
  stremioReplacement,
  stremioRewrites,
  titleAudiences,
  titleAudienceViewers,
  titleOpinions,
  titles,
  viewers,
} from './schema/index.js';

export const readReplacement = async () => (await getDb().select().from(stremioReplacement))[0];

/** A tap on the switch: what it would change is to be counted. A switch that is on is left. */
export async function askReplacement(now: Date) {
  const row = { askedAt: now, countedAt: null, marks: false, likes: false, marksAdded: 0, marksRemoved: 0, likesSet: 0, likesRemoved: 0 };
  await getDb()
    .insert(stremioReplacement)
    .values(row)
    .onConflictDoUpdate({ target: stremioReplacement.id, set: row, setWhere: sql`${stremioReplacement.confirmedAt} is null` });
}

/** Nothing where the switch was tapped again or away while it was counted. */
export async function saveCounts(
  askedAt: Date,
  counts: Pick<typeof stremioReplacement.$inferInsert, 'countedAt' | 'marks' | 'likes' | 'marksAdded' | 'marksRemoved' | 'likesSet' | 'likesRemoved'>,
) {
  await getDb().update(stremioReplacement).set(counts).where(eq(stremioReplacement.askedAt, askedAt));
}

/** The _yes_. What was settled while it was on before is forgotten: each answer is carried over once more. */
export const confirmReplacement = (now: Date, countedSince: Date) =>
  getDb().transaction(async (tx) => {
    const confirmed = await tx
      .update(stremioReplacement)
      .set({ confirmedAt: now })
      .where(sql`${stremioReplacement.confirmedAt} is null and ${stremioReplacement.countedAt} >= ${sql.param(countedSince, stremioReplacement.countedAt)}`)
      .returning({ id: stremioReplacement.id });
    if (confirmed.length) await tx.delete(stremioDecisions);
    return confirmed.length > 0;
  });

/** Switched off, or another account was connected: the numbers that were agreed to are not this one's. */
export async function endReplacement() {
  await getDb().delete(stremioReplacement);
}

export const readDecisions = () => getDb().select().from(stremioDecisions);

export async function saveDecision(decision: typeof stremioDecisions.$inferInsert) {
  await getDb()
    .insert(stremioDecisions)
    .values(decision)
    .onConflictDoUpdate({
      target: [stremioDecisions.titleId, stremioDecisions.kind],
      set: { wanted: decision.wanted, answeredAt: decision.answeredAt },
    });
}

export const readRewrites = () => getDb().select().from(stremioRewrites).orderBy(stremioRewrites.id);

/** Stored before the item is written (SPEC §4.4). */
export async function insertRewrite(rewrite: typeof stremioRewrites.$inferInsert) {
  await getDb().insert(stremioRewrites).values(rewrite);
}

/** Every answer but _not sure_, which says nothing of a title, and who the household says has seen it. */
export async function readHouseholdAnswers() {
  const db = getDb();
  const answers = await db
    .select({
      titleId: titleOpinions.titleId,
      name: titles.name,
      type: titles.type,
      viewerId: titleOpinions.viewerId,
      opinion: titleOpinions.opinion,
      updatedAt: titleOpinions.updatedAt,
    })
    .from(titleOpinions)
    .innerJoin(titles, eq(titles.imdbId, titleOpinions.titleId))
    .where(sql`${titleOpinions.opinion} <> 'skip'`)
    .orderBy(titleOpinions.titleId, titleOpinions.viewerId);
  const ids = [...new Set(answers.map(({ titleId }) => titleId))];
  // Only what a person said: with one viewer every title is theirs without anybody saying it
  const named = await db
    .select({ titleId: titleAudiences.titleId, viewerId: titleAudienceViewers.viewerId })
    .from(titleAudiences)
    .innerJoin(titleAudienceViewers, eq(titleAudienceViewers.titleId, titleAudiences.titleId))
    .innerJoin(viewers, eq(viewers.id, titleAudienceViewers.viewerId))
    .where(and(eq(titleAudiences.source, 'manual'), eq(viewers.active, true), inArray(titleAudiences.titleId, ids)));
  const marked = await db
    .select({ titleId: externalWatches.titleId, viewerId: externalWatches.viewerId })
    .from(externalWatches)
    .innerJoin(viewers, eq(viewers.id, externalWatches.viewerId))
    .where(and(eq(viewers.active, true), inArray(externalWatches.titleId, ids)));
  return { answers, named, marked };
}

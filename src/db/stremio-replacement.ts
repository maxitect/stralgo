import { and, eq, gte, inArray, isNull, ne, not, sql } from 'drizzle-orm';
import { getDb } from './index.js';
import { sourceWritten } from './outside.js';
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
import { readAudiences } from './audiences.js';

export const readReplacement = async () => (await getDb().select().from(stremioReplacement))[0];

/** A tap on the switch: what it would change is to be counted. A switch that is on is left. */
export async function askReplacement(now: Date) {
  const row = { askedAt: now, countedAt: null, failedAt: null, marks: false, likes: false, marksAdded: 0, marksRemoved: 0, likesSet: 0, likesRemoved: 0 };
  await getDb()
    .insert(stremioReplacement)
    .values(row)
    .onConflictDoUpdate({ target: stremioReplacement.id, set: row, setWhere: sql`${stremioReplacement.confirmedAt} is null` });
}

/**
 * The numbers, and in place of what was settled before, the titles that need no change: the _yes_ is for what was
 * counted. Nothing where the switch was tapped again or away while it was counted.
 */
export const saveCounts = (
  askedAt: Date,
  counts: Pick<typeof stremioReplacement.$inferInsert, 'countedAt' | 'marks' | 'likes' | 'marksAdded' | 'marksRemoved' | 'likesSet' | 'likesRemoved'>,
  settled: (typeof stremioDecisions.$inferInsert)[],
) =>
  getDb().transaction(async (tx) => {
    const saved = await tx
      .update(stremioReplacement)
      .set({ ...counts, failedAt: null })
      .where(and(eq(stremioReplacement.askedAt, askedAt), isNull(stremioReplacement.confirmedAt)))
      .returning({ id: stremioReplacement.id });
    if (!saved.length) return;
    await tx.delete(stremioDecisions);
    if (settled.length) await tx.insert(stremioDecisions).values(settled);
  });

export async function failCounts(askedAt: Date, now: Date) {
  await getDb().update(stremioReplacement).set({ failedAt: now }).where(eq(stremioReplacement.askedAt, askedAt));
}

/** The _yes_ to the numbers counted at `countedAt`, unless that was before `since`. */
export async function confirmReplacement(now: Date, countedAt: Date, since: Date) {
  const confirmed = await getDb()
    .update(stremioReplacement)
    .set({ confirmedAt: now })
    .where(and(isNull(stremioReplacement.confirmedAt), eq(stremioReplacement.countedAt, countedAt), gte(stremioReplacement.countedAt, since)))
    .returning({ id: stremioReplacement.id });
  return confirmed.length > 0;
}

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

/**
 * Every answer but _not sure_, which says nothing of a title, and who the household says has seen it, also a viewer who
 * is no longer active: what they watched was watched. What a source brought is left out (SPEC §4.7).
 */
export async function readHouseholdAnswers() {
  const db = getDb();
  const answers = await db
    .select({
      titleId: titleOpinions.titleId,
      name: titles.name,
      type: titles.type,
      viewerId: titleOpinions.viewerId,
      active: viewers.active,
      opinion: titleOpinions.opinion,
      givenBy: titleOpinions.givenBy,
      updatedAt: titleOpinions.updatedAt,
      // When the viewer last had a say: a refined answer keeps its age
      at: sql`coalesce(${titleOpinions.confirmedAt}, ${titleOpinions.updatedAt})`.mapWith(titleOpinions.updatedAt),
    })
    .from(titleOpinions)
    .innerJoin(titles, eq(titles.imdbId, titleOpinions.titleId))
    .innerJoin(viewers, eq(viewers.id, titleOpinions.viewerId))
    .where(and(ne(titleOpinions.opinion, 'skip'), not(sourceWritten)))
    .orderBy(titleOpinions.titleId, titleOpinions.viewerId);
  const ids = [...new Set(answers.map(({ titleId }) => titleId))];
  // Only what a person said: with one viewer every title is theirs without anybody saying it
  const named = await db
    .select({ titleId: titleAudiences.titleId, viewerId: titleAudienceViewers.viewerId, at: titleAudiences.decidedAt })
    .from(titleAudiences)
    .innerJoin(titleAudienceViewers, eq(titleAudienceViewers.titleId, titleAudiences.titleId))
    .where(and(eq(titleAudiences.source, 'manual'), inArray(titleAudiences.titleId, ids)));
  const marked = await db
    .select({ titleId: externalWatches.titleId, viewerId: externalWatches.viewerId, at: externalWatches.createdAt })
    .from(externalWatches)
    .where(and(inArray(externalWatches.titleId, ids), isNull(externalWatches.outsideSourceId)));
  const active = (await db.select({ id: viewers.id }).from(viewers).where(eq(viewers.active, true))).map(({ id }) => id);
  const nobody = new Set([...(await readAudiences(ids))].flatMap(([titleId, audience]) => (audience.viewerIds.length ? [] : [titleId])));
  return { answers, named, marked, active, nobody };
}

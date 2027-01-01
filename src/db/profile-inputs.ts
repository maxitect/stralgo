import { asc, eq } from 'drizzle-orm';
import type { ProfileInputs } from '../engine/profile.js';
import { readAudiences } from './audiences.js';
import { readVectors } from './embeddings.js';
import type { HouseholdDb } from './index.js';
import { activeViewers, readLibrary } from './labels.js';
import { externalWatches, titleOpinions, viewers } from './schema/index.js';

/** Everything `buildProfile` reads, for every active viewer: the library, its history, the marks, the answers and the vectors. */
export async function loadProfileInputs(db: HouseholdDb): Promise<ProfileInputs> {
  const library = new Map((await readLibrary(db)).map((entry) => [entry.item.titleId, entry]));
  const marks = await db
    .select({ titleId: externalWatches.titleId, viewerId: externalWatches.viewerId, createdAt: externalWatches.createdAt })
    .from(externalWatches)
    .innerJoin(viewers, eq(viewers.id, externalWatches.viewerId))
    .where(eq(viewers.active, true))
    .orderBy(asc(externalWatches.titleId), asc(viewers.position));
  const seen = Map.groupBy(marks, (mark) => mark.titleId);

  const answers = await db
    .select({
      titleId: titleOpinions.titleId,
      viewerId: titleOpinions.viewerId,
      opinion: titleOpinions.opinion,
      updatedAt: titleOpinions.updatedAt,
    })
    .from(titleOpinions)
    .innerJoin(viewers, eq(viewers.id, titleOpinions.viewerId))
    .where(eq(viewers.active, true))
    .orderBy(asc(titleOpinions.titleId), asc(viewers.position));
  const opinions = Map.groupBy(answers, (answer) => answer.titleId);

  const titleIds = [...new Set([...library.keys(), ...seen.keys(), ...opinions.keys()])].sort();
  const audiences = await readAudiences(db, titleIds);
  const vectors = await readVectors(titleIds);

  return {
    viewers: await activeViewers(db),
    titles: titleIds.map((titleId) => ({
      titleId,
      item: library.get(titleId)?.item,
      snapshots: library.get(titleId)?.snapshots ?? [],
      episodes: library.get(titleId)?.episodes ?? [],
      audience: audiences.get(titleId),
      seen: seen.get(titleId) ?? [],
      opinions: opinions.get(titleId) ?? [],
      vector: vectors.get(titleId),
    })),
  };
}

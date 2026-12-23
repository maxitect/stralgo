import { asc, eq } from 'drizzle-orm';
import type { ProfileInputs } from '../engine/profile.js';
import { readAudiences } from './audiences.js';
import { readVectors } from './embeddings.js';
import { getDb } from './index.js';
import { activeViewers, readLibrary } from './labels.js';
import { externalWatches, viewers } from './schema/index.js';

/** Everything `buildProfile` reads, for every active viewer: the library, its history, the marks and the vectors. */
export async function loadProfileInputs(): Promise<ProfileInputs> {
  const library = new Map((await readLibrary()).map((entry) => [entry.item.titleId, entry]));
  const marks = await getDb()
    .select({ titleId: externalWatches.titleId, viewerId: externalWatches.viewerId, createdAt: externalWatches.createdAt })
    .from(externalWatches)
    .innerJoin(viewers, eq(viewers.id, externalWatches.viewerId))
    .where(eq(viewers.active, true))
    .orderBy(asc(externalWatches.titleId), asc(viewers.position));
  const seen = Map.groupBy(marks, (mark) => mark.titleId);

  const titleIds = [...new Set([...library.keys(), ...seen.keys()])].sort();
  const audiences = await readAudiences(titleIds);
  const vectors = await readVectors(titleIds);

  return {
    viewers: await activeViewers(),
    titles: titleIds.map((titleId) => ({
      titleId,
      item: library.get(titleId)?.item,
      snapshots: library.get(titleId)?.snapshots ?? [],
      episodes: library.get(titleId)?.episodes ?? [],
      audience: audiences.get(titleId),
      seen: seen.get(titleId) ?? [],
      vector: vectors.get(titleId),
    })),
  };
}

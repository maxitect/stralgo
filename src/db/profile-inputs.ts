import { asc, eq, inArray } from 'drizzle-orm';
import type { ProfileInputs } from '../engine/profile.js';
import { readAudiences } from './audiences.js';
import { readVectors } from './embeddings.js';
import { getDb } from './index.js';
import { externalWatches, libraryItems, librarySnapshots, seriesEpisodes, viewers } from './schema/index.js';

/** Everything `buildProfile` reads, for every active viewer: the library, its history, the marks and the vectors. */
export async function loadProfileInputs(): Promise<ProfileInputs> {
  const db = getDb();
  const active = await db
    .select({ id: viewers.id, slug: viewers.slug, name: viewers.name })
    .from(viewers)
    .where(eq(viewers.active, true))
    .orderBy(asc(viewers.position));
  const items = await db.select().from(libraryItems).orderBy(asc(libraryItems.titleId));
  const marks = await db
    .select({ titleId: externalWatches.titleId, viewerId: externalWatches.viewerId, createdAt: externalWatches.createdAt })
    .from(externalWatches)
    .innerJoin(viewers, eq(viewers.id, externalWatches.viewerId))
    .where(eq(viewers.active, true))
    .orderBy(asc(externalWatches.titleId), asc(viewers.position));

  const library = new Map(items.map((item) => [item.titleId, item]));
  const titleIds = [...new Set([...library.keys(), ...marks.map((mark) => mark.titleId)])].sort();
  const snapshots = Map.groupBy(
    await db
      .select()
      .from(librarySnapshots)
      .where(inArray(librarySnapshots.titleId, titleIds))
      .orderBy(asc(librarySnapshots.titleId), asc(librarySnapshots.capturedAt), asc(librarySnapshots.id)),
    (snapshot) => snapshot.titleId,
  );
  const episodes = Map.groupBy(
    await db
      .select()
      .from(seriesEpisodes)
      .where(inArray(seriesEpisodes.titleId, titleIds))
      .orderBy(asc(seriesEpisodes.titleId), asc(seriesEpisodes.seasonNumber), asc(seriesEpisodes.episodeNumber)),
    (episode) => episode.titleId,
  );
  const seen = Map.groupBy(marks, (mark) => mark.titleId);
  const audiences = await readAudiences(titleIds);
  const vectors = await readVectors(titleIds);

  return {
    viewers: active,
    titles: titleIds.map((titleId) => ({
      titleId,
      item: library.get(titleId),
      snapshots: snapshots.get(titleId) ?? [],
      episodes: episodes.get(titleId) ?? [],
      audience: audiences.get(titleId),
      seen: seen.get(titleId) ?? [],
      vector: vectors.get(titleId),
    })),
  };
}

import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import { type Answered, NOBODY, readAudiences, writeManualAudience } from './audiences.js';
import { getDb } from './index.js';
import { externalWatches, libraryItems, librarySnapshots, seriesEpisodes, titles, viewers } from './schema/index.js';

export const activeViewers = () =>
  getDb().select().from(viewers).where(eq(viewers.active, true)).orderBy(asc(viewers.position));

/**
 * Sets a title's manual audience and replaces its watches outside Stremio with one per viewer of that audience
 * in `seenBy`, in one transaction (SPEC §8.3). A mark made on the Dismiss page stays; one saved here becomes
 * the Label page's. A source's mark (SPEC §4.7) of a viewer the save does not name stays too; "nobody" names all.
 */
export async function writeLabel(titleId: string, viewerIds: Answered, seenBy: number[], db: Pick<ReturnType<typeof getDb>, 'select' | 'transaction'> = getDb()) {
  await db.transaction(async (tx) => {
    await writeManualAudience(titleId, viewerIds, tx);
    const named =
      viewerIds === NOBODY ? undefined : or(isNull(externalWatches.outsideSourceId), inArray(externalWatches.viewerId, [...viewerIds, ...seenBy]));
    await tx.delete(externalWatches).where(and(eq(externalWatches.titleId, titleId), eq(externalWatches.fromDismiss, false), named));
    if (seenBy.length) {
      await tx
        .insert(externalWatches)
        .values(seenBy.map((viewerId) => ({ titleId, viewerId })))
        .onConflictDoUpdate({ target: [externalWatches.titleId, externalWatches.viewerId], set: { fromDismiss: false } });
    }
  });
}

const groupByTitle = <Row extends { titleId: string }>(rows: Row[]) => Map.groupBy(rows, (row) => row.titleId);

/** The manual audience of each title that has one, with who the Label page says saw it outside Stremio. */
export async function readLabels(titleIds: string[]) {
  const audiences = await readAudiences(titleIds);
  const seen = groupByTitle(
    await getDb()
      .select()
      .from(externalWatches)
      .where(and(inArray(externalWatches.titleId, titleIds), eq(externalWatches.fromDismiss, false))),
  );
  return new Map(
    [...audiences]
      .filter(([, audience]) => audience.source === 'manual')
      .map(([titleId, { viewerIds }]) => [
        titleId,
        { viewerIds, seenBy: (seen.get(titleId) ?? []).map(({ viewerId }) => viewerId) },
      ]),
  );
}

/** Every library title, removed ones included, with what its engagement is read from. */
export async function readLibrary() {
  const db = getDb();
  const items = await db.select().from(libraryItems);
  const ids = items.map(({ titleId }) => titleId);
  const known = new Map(
    (await db.select().from(titles).where(inArray(titles.imdbId, ids))).map((title) => [title.imdbId, title]),
  );
  const snapshots = groupByTitle(await db.select().from(librarySnapshots).where(inArray(librarySnapshots.titleId, ids)));
  const episodes = groupByTitle(await db.select().from(seriesEpisodes).where(inArray(seriesEpisodes.titleId, ids)));
  return items.map((item) => ({
    item,
    // The snapshot's foreign key guarantees the title
    title: known.get(item.titleId)!,
    snapshots: snapshots.get(item.titleId) ?? [],
    episodes: episodes.get(item.titleId) ?? [],
  }));
}

export async function isLibraryTitle(titleId: string): Promise<boolean> {
  const found = await getDb().select({ titleId: libraryItems.titleId }).from(libraryItems).where(eq(libraryItems.titleId, titleId));
  return found.length > 0;
}

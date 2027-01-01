import type { HouseholdDb } from '../db/index.js';
import { libraryItems, stremioMarks, stremioRewrites } from '../db/schema/index.js';
import type { fetchLibrary } from '../sources/stremio.js';
import { isImdbId, toLibraryRow } from './library-row.js';
import { withoutOwnMarks } from './own-marks.js';

/**
 * How much of the stored library the fetched one holds. An item keeps the moment it was added, which no two accounts
 * share, while they may well share popular titles. `sync` counts its items the same way: without those that exist for a
 * mark of stralgo's alone, which could hide a library cut short.
 */
export async function compareWithStored(db: HouseholdDb, fetched: Awaited<ReturnType<typeof fetchLibrary>>) {
  const stored = await db.select({ titleId: libraryItems.titleId, ctime: libraryItems.ctime }).from(libraryItems);
  const known = new Set(stored.map(({ titleId }) => titleId));
  const marks = Map.groupBy(await db.select().from(stremioMarks), (mark) => mark.titleId);
  const rewrites = Map.groupBy(await db.select().from(stremioRewrites), (rewrite) => rewrite.titleId);
  const items = fetched
    .filter((item) => isImdbId(item._id) && (item.type === 'movie' || item.type === 'series'))
    .map(toLibraryRow)
    .filter((row) => known.has(row.titleId) || !withoutOwnMarks(row, marks.get(row.titleId) ?? [], rewrites.get(row.titleId) ?? []).onlyOurs);
  const added = new Map(items.map(({ titleId, ctime }) => [titleId, ctime?.getTime()]));
  const shared = stored.filter(({ titleId, ctime }) => added.has(titleId) && added.get(titleId) === ctime?.getTime());
  return { items: items.length, stored: stored.length, shared: shared.length };
}

import { getDb } from '../db/index.js';
import { libraryItems } from '../db/schema/index.js';
import type { fetchLibrary } from '../sources/stremio.js';
import { isImdbId, toLibraryRow } from './library-row.js';

/**
 * How much of the stored library the fetched one holds. An item keeps the moment it was added, which no two accounts
 * share, while they may well share popular titles. `sync` counts its items the same way.
 */
export async function compareWithStored(fetched: Awaited<ReturnType<typeof fetchLibrary>>) {
  const stored = await getDb().select({ titleId: libraryItems.titleId, ctime: libraryItems.ctime }).from(libraryItems);
  const items = fetched.filter((item) => isImdbId(item._id) && (item.type === 'movie' || item.type === 'series'));
  const added = new Map(items.map(toLibraryRow).map(({ titleId, ctime }) => [titleId, ctime?.getTime()]));
  const shared = stored.filter(({ titleId, ctime }) => added.has(titleId) && added.get(titleId) === ctime?.getTime());
  return { items: items.length, stored: stored.length, shared: shared.length };
}

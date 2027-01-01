import { and, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { HouseholdDb } from '../db/index.js';
import { libraryItems, librarySnapshots, stremioMarks, stremioRewrites, titles, titleSources, titleType } from '../db/schema/index.js';
import { stremioKey, UNREADABLE_KEY } from '../db/stremio-connection.js';
import { fetchLibrary } from '../sources/stremio.js';
import { diffLibraryItem } from './diff-library-item.js';
import { isImdbId, toLibraryRow } from './library-row.js';
import { withoutOwnMarks } from './own-marks.js';
import { clearWatchedPicks } from './picks.js';

const titleTypeSchema = z.enum(titleType.enumValues);
const isTitleType = (type: string) => titleTypeSchema.safeParse(type).success;

/**
 * Copies the Stremio library into the knowledge base (SPEC §4.4). Reads the account, never writes to it. The marks that
 * stralgo sent are taken out here, so that no reader of the stored library meets one.
 */
export async function sync(db: HouseholdDb, fetchItems: typeof fetchLibrary = fetchLibrary) {
  const held = await stremioKey(db);
  if (held.key === null) {
    throw new Error(
      held.unreadable
        ? `${UNREADABLE_KEY}: connect Stremio again`
        : 'STREMIO_AUTH_KEY is not set and Stremio was not connected in the app',
    );
  }

  const fetched = await fetchItems(held.key);
  // The two accounts' histories would be mixed (SPEC §8.3)
  if ((await stremioKey(db)).key !== held.key) {
    throw new Error('The Stremio key was changed while the library was read: nothing written');
  }
  const imdbItems = fetched.filter((item) => isImdbId(item._id));
  const items = imdbItems.filter((item) => isTitleType(item.type));
  const otherTypes = imdbItems.map((item) => item.type).filter((type) => !isTitleType(type));
  const skipped = fetched.length - items.length;

  const { written, added, unchanged, missing } = await db.transaction(async (tx) => {
    const stored = new Map((await tx.select().from(libraryItems)).map((row) => [row.titleId, row]));
    // Read after the fetch: a mark is stored before it is sent, so every one the library can hold is here
    const marks = Map.groupBy(await tx.select().from(stremioMarks), (mark) => mark.titleId);
    const rewrites = Map.groupBy(await tx.select().from(stremioRewrites), (rewrite) => rewrite.titleId);
    const rows = items.flatMap((item) => {
      const { row, onlyOurs } = withoutOwnMarks(toLibraryRow(item), marks.get(item._id) ?? [], rewrites.get(item._id) ?? []);
      // An item that exists for our mark alone is not in the household's library
      return onlyOurs && !stored.has(row.titleId) ? [] : [row];
    });
    // An empty or truncated response must not look like a mass deletion
    if (rows.length < stored.size / 2) {
      throw new Error(`Stremio returned ${rows.length} items but ${stored.size} are stored: nothing written`);
    }

    let written = 0;
    let added = 0;
    for (const row of rows) {
      const previous = stored.get(row.titleId);
      if (!diffLibraryItem(previous, row)) continue;

      const title = { imdbId: row.titleId, name: row.name, type: titleTypeSchema.parse(row.stremioType) };
      // SPEC §4.1: TMDB's name and type win once the title has a TMDB id
      await tx
        .insert(titles)
        .values(title)
        .onConflictDoUpdate({
          target: titles.imdbId,
          set: { name: title.name, type: title.type },
          setWhere: and(
            isNull(titles.enrichedAt),
            isNull(titles.tmdbId),
            sql`(${titles.name}, ${titles.type}) is distinct from (excluded.name, excluded.type)`,
          ),
        });
      await tx.insert(titleSources).values({ titleId: row.titleId, source: 'library' }).onConflictDoNothing();
      await tx.insert(librarySnapshots).values(row);
      written += 1;
      if (!previous) added += 1;
    }

    const returned = new Set(fetched.map((item) => item._id));
    return { written, added, unchanged: rows.length - written, missing: [...stored.keys()].filter((id) => !returned.has(id)).length };
  });

  await clearWatchedPicks(db);

  console.log(
    `sync: ${fetched.length} fetched, ${added} new, ${written - added} changed, ` +
      `${unchanged} unchanged, ${skipped} skipped (not an IMDb film or series)`,
  );
  if (otherTypes.length) {
    console.warn(
      `sync: ${otherTypes.length} items with an IMDb id skipped, neither movie nor series: ` +
        [...new Set(otherTypes)].join(', '),
    );
  }
  if (missing) console.warn(`sync: ${missing} stored items were not returned by Stremio and are left as they are`);

  return { rowsRead: fetched.length, rowsWritten: written, rowsSkipped: skipped };
}

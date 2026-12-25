import type { Readable } from 'node:stream';
import { sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { titleImdbGenres, titles } from '../db/schema/index.js';
import { fetchBasics, readGenres } from '../sources/imdb.js';

/**
 * Stores IMDb's genres of the titles in the catalogue (SPEC §10.4). The table is made to match the dataset in one
 * transaction, so a failed download or a bad row leaves it as it was.
 */
export async function imdbGenres(source: () => Promise<Readable> = fetchBasics) {
  const catalogue = new Set((await getDb().select({ id: titles.imdbId }).from(titles)).map(({ id }) => id));
  const gzipped = await source();
  const ids: string[] = [];
  const genres: string[] = [];
  let read = 0;
  try {
    for await (const row of readGenres(gzipped, catalogue)) {
      read += 1;
      for (const genre of row.genres) {
        ids.push(row.tconst);
        genres.push(genre);
      }
    }
  } finally {
    gzipped.destroy();
  }
  // A file with none of the catalogue's titles is not the dataset: it must not empty the table
  if (catalogue.size && !read) throw new Error('IMDb basics dataset names no title of the catalogue');

  const loaded = sql`unnest(${sql.param(ids)}::text[], ${sql.param(genres)}::text[]) as loaded (title_id, genre)`;
  const written = await getDb().transaction(async (tx) => {
    const removed = await tx.execute(sql`
      delete from ${titleImdbGenres} as held
      where not exists (select from ${loaded} where loaded.title_id = held.title_id and loaded.genre = held.genre)
    `);
    const added = await tx.execute(sql`
      insert into ${titleImdbGenres} (title_id, genre)
      select title_id, genre from ${loaded}
      on conflict do nothing
    `);
    return { removed: removed.rowCount ?? 0, added: added.rowCount ?? 0 };
  });

  console.log(`imdb-genres: ${read} titles read, ${written.added} genres added, ${written.removed} removed`);
  return { rowsRead: read, rowsWritten: written.added + written.removed, rowsSkipped: 0 };
}

import type { Readable } from 'node:stream';
import { sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { titleImdbGenres, titles, titleYears } from '../db/schema/index.js';
import { fetchBasics, readBasics } from '../sources/imdb.js';

/**
 * Stores IMDb's genres of the titles in the catalogue, and the years of its series (SPEC §10.4). Each table is made to match the dataset in one
 * transaction, so a failed download or a bad row leaves it as it was.
 */
export async function imdbGenres(source: () => Promise<Readable> = fetchBasics) {
  const catalogue = new Set((await getDb().select({ id: titles.imdbId }).from(titles)).map(({ id }) => id));
  const gzipped = await source();
  const ids: string[] = [];
  const genres: string[] = [];
  const dated: (typeof titleYears.$inferInsert)[] = [];
  let read = 0;
  try {
    for await (const row of readBasics(gzipped, catalogue)) {
      read += 1;
      if (row.years) dated.push({ titleId: row.tconst, ...row.years });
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
    const years = sql`unnest(
      ${sql.param(dated.map((one) => one.titleId))}::text[],
      ${sql.param(dated.map((one) => one.startYear))}::int[],
      ${sql.param(dated.map((one) => one.endYear))}::int[]
    ) as loaded (title_id, start_year, end_year)`;
    const undated = await tx.execute(sql`
      delete from ${titleYears} as held
      where not exists (select from ${years} where loaded.title_id = held.title_id)
    `);
    const redated = await tx.execute(sql`
      insert into ${titleYears} as held (title_id, start_year, end_year)
      select title_id, start_year, end_year from ${years}
      on conflict (title_id) do update set start_year = excluded.start_year, end_year = excluded.end_year
      where (held.start_year, held.end_year) is distinct from (excluded.start_year, excluded.end_year)
    `);
    return {
      removed: removed.rowCount ?? 0,
      added: added.rowCount ?? 0,
      years: (undated.rowCount ?? 0) + (redated.rowCount ?? 0),
    };
  });

  console.log(`imdb-genres: ${read} titles read, ${written.added} genres added, ${written.removed} removed, ${written.years} years changed`);
  return { rowsRead: read, rowsWritten: written.added + written.removed + written.years, rowsSkipped: 0 };
}

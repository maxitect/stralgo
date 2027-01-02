import type { Readable } from 'node:stream';
import { sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { imdbRatings } from '../db/schema/index.js';
import { fetchRatings, readRatings } from '../sources/imdb.js';

const BATCH_SIZE = 10_000;

/**
 * Loads IMDb's ratings dataset (SPEC §10.4) into a temporary table and merges it in the same transaction, so a failed
 * download or a bad row leaves `imdb_ratings` as it was. An unchanged rating is not touched.
 */
export async function ratings(source: () => Promise<Readable> = fetchRatings) {
  const gzipped = await source();
  const loading = getDb().transaction(async (tx) => {
    await tx.execute(sql`
      create temporary table ratings_load on commit drop as
      select imdb_id, average_rating, vote_count from ${imdbRatings} with no data
    `);
    let read = 0;
    let ids: string[] = [];
    let averages: number[] = [];
    let votes: number[] = [];
    const load = async () => {
      if (!ids.length) return;
      await tx.execute(sql`
        insert into ratings_load
        select * from unnest(${sql.param(ids)}::text[], ${sql.param(averages)}::float8[], ${sql.param(votes)}::int[])
      `);
      read += ids.length;
      ids = [];
      averages = [];
      votes = [];
    };
    for await (const row of readRatings(gzipped)) {
      ids.push(row.tconst);
      averages.push(row.averageRating);
      votes.push(row.numVotes);
      if (ids.length === BATCH_SIZE) await load();
    }
    await load();
    // Autovacuum never analyses a temporary table
    await tx.execute(sql`analyze ratings_load`);
    // A table last vacuumed or analysed while empty counts as empty: a nested loop would read it again for each loaded row
    await tx.execute(sql`set local enable_nestloop = off`);

    // Unchanged rows are left out before the insert: `on conflict` would lock each of them, which is a write
    const { rows } = await tx.execute<{ inserted: number; updated: number }>(sql`
      with merged as (
        insert into ${imdbRatings} (imdb_id, average_rating, vote_count)
        select * from ratings_load as loaded
        where not exists (
          select from ${imdbRatings} as held
          where held.imdb_id = loaded.imdb_id
            and held.average_rating = loaded.average_rating
            and held.vote_count = loaded.vote_count
        )
        on conflict (imdb_id) do update
          set average_rating = excluded.average_rating, vote_count = excluded.vote_count, updated_at = now()
        returning (old.imdb_id is null) as inserted
      )
      select count(*) filter (where inserted)::int as inserted, count(*) filter (where not inserted)::int as updated
      from merged
    `);
    return { read, ...rows[0]! };
  });
  // A failure before the first read leaves the file open, and Node ends the process when it collects an open handle
  const counts = await loading.finally(() => gzipped.destroy());

  const { read, inserted, updated } = counts;
  const unchanged = read - inserted - updated;
  console.log(`ratings: ${read} read, ${inserted} inserted, ${updated} updated, ${unchanged} unchanged`);
  return {
    rowsRead: read,
    rowsWritten: inserted + updated,
    rowsSkipped: unchanged,
    counters: { ratings_inserted: inserted, ratings_updated: updated },
  };
}

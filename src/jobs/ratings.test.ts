import { createReadStream, readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { gunzipSync, gzipSync } from 'node:zlib';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb, instanceDb } from '../db/index.js';
import { withJobRun } from '../db/job-run.js';
import { imdbRatings, jobRunCounts, jobRuns } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ratings } from './ratings.js';

const db = useTestDb();

const file = (name = '') => `fixtures/imdb/title.ratings${name}.tsv.gz`;
const fixture = (name?: string) => () => Promise.resolve<Readable>(createReadStream(file(name)));
const rowsOf = (name?: string) => gunzipSync(readFileSync(file(name))).toString().trimEnd().split('\n').slice(1);
const FIXTURE_ROWS = rowsOf().length;

const run = (source = fixture()) => withJobRun(db, 'ratings', () => ratings(source));
const held = () => db.select().from(imdbRatings).orderBy(asc(imdbRatings.imdbId));
const lastRun = async () => {
  const [last] = await db.select().from(jobRuns).orderBy(desc(jobRuns.id)).limit(1);
  const counts = await db.select().from(jobRunCounts).where(eq(jobRunCounts.jobRunId, last!.id));
  return { ...last!, counters: Object.fromEntries(counts.map(({ counter, value }) => [counter, value])) };
};

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('ratings', () => {
  it('stores every row of the dataset', async () => {
    await run();
    expect(await db.$count(imdbRatings)).toBe(FIXTURE_ROWS);
    expect(await lastRun()).toMatchObject({
      outcome: 'succeeded',
      rowsRead: FIXTURE_ROWS,
      rowsWritten: FIXTURE_ROWS,
      rowsSkipped: 0,
      counters: { ratings_inserted: FIXTURE_ROWS, ratings_updated: 0 },
    });
  });

  it('writes nothing on a second run of the same file', async () => {
    await run();
    const before = await held();
    await run();
    // `updatedAt` included
    expect(await held()).toEqual(before);
    expect(await lastRun()).toMatchObject({
      rowsRead: FIXTURE_ROWS,
      rowsWritten: 0,
      rowsSkipped: FIXTURE_ROWS,
      counters: { ratings_inserted: 0, ratings_updated: 0 },
    });
  });

  it('updates only a changed row, and adds a new one', async () => {
    await run();
    const before = await held();
    const [first, second, ...rest] = rowsOf();
    const [id, rating] = second!.split('\t');
    const tsv = ['tconst\taverageRating\tnumVotes', first, `${id}\t${rating}\t77`, ...rest, 'tt99100999\t5.5\t10'];
    await run(() => Promise.resolve(Readable.from([gzipSync(tsv.join('\n'))])));

    expect((await lastRun()).counters).toEqual({ ratings_inserted: 1, ratings_updated: 1 });
    const after = await held();
    const changed = after.filter(
      (row) => row.updatedAt.getTime() !== before.find((old) => old.imdbId === row.imdbId)?.updatedAt.getTime(),
    );
    expect(changed.map((row) => [row.imdbId, row.voteCount])).toEqual([
      [id, 77],
      ['tt99100999', 10],
    ]);
  });

  it.each([
    ['a truncated file', '.truncated'],
    ['a malformed row', '.malformed'],
  ])('leaves the old ratings in place after %s, and recovers', async (_case, name) => {
    await run();
    // Differs from the file, so a partial load would show
    await db.update(imdbRatings).set({ voteCount: 1 });
    await db.delete(imdbRatings).where(eq(imdbRatings.imdbId, 'tt0000000'));
    const before = await held();

    await expect(run(fixture(name))).rejects.toThrow();
    expect(await held()).toEqual(before);
    expect(await lastRun()).toMatchObject({ outcome: 'failed', error: expect.any(String), rowsWritten: 0 });

    await run();
    expect(await lastRun()).toMatchObject({
      outcome: 'succeeded',
      counters: { ratings_inserted: 1, ratings_updated: FIXTURE_ROWS - 1 },
    });
  });

  it('keeps none of the batches read before a bad row', async () => {
    await run();
    const before = await held();
    // More rows than one batch holds, so that the first is loaded when the last row fails
    const rows = Array.from({ length: 10_001 }, (_, i) => `tt${99200000 + i}\t5.5\t10`);
    const tsv = ['tconst\taverageRating\tnumVotes', ...rows, 'tt99300000\t5.5\tmany'];
    await expect(run(() => Promise.resolve(Readable.from([gzipSync(tsv.join('\n'))])))).rejects.toThrow('numVotes');
    expect(await held()).toEqual(before);
  });

  it.each(['vacuum', 'analyze'])('reads the table no more often with more rows to load, after %s found it empty', async (statement) => {
    await instanceDb().execute(sql`${sql.raw(statement)} ${imdbRatings}`);
    const scans = async () => {
      // The pool hands out the connection it got back last, which is the job's: it reports what it did only now
      await getDb().execute(sql`select pg_stat_force_next_flush()`);
      const { rows } = await getDb().execute<{ scans: number }>(sql`
        select seq_scan::int as scans from pg_stat_user_tables where relname = 'imdb_ratings'`);
      return rows[0]!.scans;
    };
    const before = await scans();
    const rows = Array.from({ length: 2_000 }, (_, i) => `tt${99200000 + i}\t5.5\t10`);
    const tsv = ['tconst\taverageRating\tnumVotes', ...rows];
    expect(await ratings(() => Promise.resolve(Readable.from([gzipSync(tsv.join('\n'))])))).toMatchObject({ rowsWritten: 2_000 });
    const made = (await scans()) - before;
    // None would mean that the scans were not reported
    expect(made).toBeGreaterThan(0);
    expect(made).toBeLessThan(10);
  });

  it('closes the dataset when the database fails before it is read', async () => {
    const source = await fixture()();
    vi.spyOn(getDb(), 'transaction').mockRejectedValueOnce(new Error('no connection'));
    await expect(ratings(() => Promise.resolve(source))).rejects.toThrow('no connection');
    expect(source.destroyed).toBe(true);
  });

  it('records a failed download', async () => {
    await expect(run(() => Promise.reject(new Error('IMDb ratings dataset returned HTTP 503')))).rejects.toThrow('503');
    expect(await lastRun()).toMatchObject({ outcome: 'failed', error: 'IMDb ratings dataset returned HTTP 503' });
  });
});

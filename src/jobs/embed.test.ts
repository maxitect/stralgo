import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withJobRun } from '../db/job-run.js';
import {
  currentModel,
  genres,
  jobRunCounts,
  jobRuns,
  people,
  titleCountries,
  titleEmbeddings,
  titleGenres,
  titlePeople,
  titles,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { BATCH_SIZE, embedDocuments, KEY_REJECTED } from '../sources/embeddings.js';
import { embed } from './embed.js';

const db = useTestDb();

const fakeClient = () =>
  vi.fn<typeof embedDocuments>(async (documents) => ({
    vectors: documents.map(() => Array.from({ length: currentModel.dimension }, (_, i) => (i === 0 ? 1 : 0))),
    tokens: documents.length,
  }));

const id = (index: number) => `tt99200${String(index).padStart(3, '0')}`;
const seed = (count: number) =>
  db.insert(titles).values(
    Array.from({ length: count }, (_, index) => ({
      imdbId: id(index),
      type: 'movie' as const,
      name: `Synthetic ${index}`,
      overview: 'A synthetic overview.',
    })),
  );

const stored = () => db.select().from(titleEmbeddings).orderBy(asc(titleEmbeddings.titleId));
const sentDocuments = (client: ReturnType<typeof fakeClient>) => client.mock.calls.flatMap(([documents]) => documents);
const run = (client: typeof embedDocuments) => withJobRun(db, 'embed', () => embed(client));
const lastRun = async () => (await db.select().from(jobRuns).orderBy(asc(jobRuns.id))).at(-1)!;
const counters = async (jobRunId: number) =>
  Object.fromEntries(
    (await db.select().from(jobRunCounts).where(eq(jobRunCounts.jobRunId, jobRunId))).map((row) => [
      row.counter,
      row.value,
    ]),
  );

beforeEach(() => {
  vi.stubEnv('GEMINI_API_KEY', 'synthetic-key');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('embed', () => {
  it('makes no call and writes nothing when run again on the seeded fixtures', async () => {
    execFileSync(process.execPath, ['--import', 'tsx', 'scripts/seed-fixtures.ts']);
    const client = fakeClient();
    await run(client);
    const before = await stored();
    expect(before.length).toBe((await db.select().from(titles)).length);
    expect(sentDocuments(client)).toHaveLength(before.length);

    client.mockClear();
    await run(client);
    expect(client).not.toHaveBeenCalled();
    expect(await stored()).toEqual(before);
    const { id: runId, rowsWritten, rowsSkipped } = await lastRun();
    expect([rowsWritten, rowsSkipped]).toEqual([0, before.length]);
    expect(await counters(runId)).toEqual({
      titles_embedded: 0,
      titles_reembedded: 0,
      titles_unchanged: before.length,
      titles_failed: 0,
    });
  });

  it('builds the document from the joined rows, with the cast in billing order', async () => {
    await db
      .insert(titles)
      .values({ imdbId: id(1), type: 'movie', name: 'Synthetic', releaseDate: '1999-05-01', tagline: 'A line.' });
    await db.insert(genres).values([{ id: 1, name: 'Western' }, { id: 2, name: 'Drama' }]);
    await db.insert(titleGenres).values([{ titleId: id(1), genreId: 1 }, { titleId: id(1), genreId: 2 }]);
    await db.insert(people).values([{ id: 1, name: 'Ann' }, { id: 2, name: 'Bea' }, { id: 3, name: 'Cal' }]);
    await db.insert(titlePeople).values([
      { titleId: id(1), personId: 1, role: 'cast', billingOrder: 1 },
      { titleId: id(1), personId: 2, role: 'cast', billingOrder: 0 },
      { titleId: id(1), personId: 3, role: 'director' },
    ]);
    await db.insert(titleCountries).values({ titleId: id(1), countryCode: 'GB' });

    const client = fakeClient();
    await run(client);
    expect(sentDocuments(client)).toEqual([
      'Synthetic (1999) · movie\nGenres: Drama, Western\nOverview: A line.\nCast: Bea, Ann · Directed by: Cal\nCountry: GB',
    ]);
  });

  it('re-embeds only the title whose document changed', async () => {
    await seed(3);
    const client = fakeClient();
    await run(client);
    const before = await stored();

    await db.update(titles).set({ overview: 'Another overview.' }).where(eq(titles.imdbId, id(1)));
    client.mockClear();
    await run(client);

    expect(sentDocuments(client)).toEqual(['Synthetic 1 · movie\nOverview: Another overview.']);
    const after = await stored();
    expect(after[1]!.documentHash).not.toBe(before[1]!.documentHash);
    expect(after[1]!.embeddedAt.getTime()).toBeGreaterThan(before[1]!.embeddedAt.getTime());
    expect([after[0], after[2]]).toEqual([before[0], before[2]]);
    expect(await counters((await lastRun()).id)).toEqual({
      titles_embedded: 0,
      titles_reembedded: 1,
      titles_unchanged: 2,
      titles_failed: 0,
    });
  });

  it('keeps each batch as it completes, so an interrupted run resumes without paying twice', async () => {
    await seed(2 * BATCH_SIZE + 50);
    const client = fakeClient();
    const interrupted = fakeClient()
      .mockImplementationOnce(client)
      .mockImplementation(async () => {
        throw new Error(`${KEY_REJECTED}: HTTP 403`);
      });
    await expect(run(interrupted)).rejects.toThrow(KEY_REJECTED);
    expect(await stored()).toHaveLength(BATCH_SIZE);

    client.mockClear();
    await run(client);
    expect(client.mock.calls.map(([documents]) => documents.length)).toEqual([BATCH_SIZE, 50]);
    expect(await stored()).toHaveLength(2 * BATCH_SIZE + 50);
  });

  it('rejects a wrong-length vector, records the failure and keeps the stored vectors', async () => {
    await seed(3);
    await run(fakeClient());
    const before = await stored();

    await db.update(titles).set({ overview: 'Another overview.' });
    vi.stubGlobal('fetch', async () => new Response(readFileSync('fixtures/embeddings/wrong-length.json', 'utf8')));
    await expect(run(embedDocuments)).rejects.toThrow('Too many failed');

    expect(await lastRun()).toMatchObject({ outcome: 'failed', error: expect.stringContaining('3 failed') });
    expect(await stored()).toEqual(before);
  });

  it('counts a failed batch and goes on when the rest succeed', async () => {
    await seed(11 * BATCH_SIZE);
    const client = fakeClient().mockRejectedValueOnce(new Error('Gemini refused a batch: HTTP 400'));
    await run(client);

    expect(client).toHaveBeenCalledTimes(11);
    expect(await stored()).toHaveLength(10 * BATCH_SIZE);
    const last = await lastRun();
    expect(last.outcome).toBe('succeeded');
    expect(await counters(last.id)).toMatchObject({ titles_embedded: 10 * BATCH_SIZE, titles_failed: BATCH_SIZE });
  });

  it('warns and succeeds when a single title fails', async () => {
    await seed(1);
    const client = fakeClient().mockRejectedValueOnce(new Error('Gemini refused a batch: HTTP 400'));
    await run(client);
    expect((await lastRun()).outcome).toBe('succeeded');
    expect(await stored()).toEqual([]);
  });

  it('stops after three failed batches in a row', async () => {
    await seed(5 * BATCH_SIZE);
    const client = fakeClient().mockRejectedValue(new Error('Gemini refused a batch: HTTP 503'));
    await expect(run(client)).rejects.toThrow('HTTP 503');
    expect(client).toHaveBeenCalledTimes(3);
  });

  it('sends nothing while another run holds the lock', async () => {
    await seed(3);
    const second = fakeClient();
    const first = fakeClient().mockImplementationOnce(async (documents, request) => {
      await run(second);
      return fakeClient()(documents, request);
    });
    await run(first);
    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
    expect(await stored()).toHaveLength(3);
  });

  it('does not start without a key', async () => {
    vi.stubEnv('GEMINI_API_KEY', undefined);
    const client = fakeClient();
    await expect(run(client)).rejects.toThrow('GEMINI_API_KEY is not set');
    expect(client).not.toHaveBeenCalled();
  });
});

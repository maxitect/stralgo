import { describe, expect, it } from 'vitest';
import { withJobRun } from './job-run.js';
import { jobRunCounts, jobRuns, titleSources } from './schema/index.js';
import { useTestDb } from './test-db.js';
import { instanceDb } from './index.js';

const db = useTestDb();
const runs = () => db.select().from(jobRuns);

describe('withJobRun', () => {
  it('records a success with its counts', async () => {
    await withJobRun(db, 'sync', async () => ({ rowsRead: 3, rowsWritten: 2, rowsSkipped: 1 }));
    const [run] = await runs();
    expect(run).toMatchObject({
      jobName: 'sync',
      outcome: 'succeeded',
      error: null,
      rowsRead: 3,
      rowsWritten: 2,
      rowsSkipped: 1,
    });
    expect(run!.finishedAt).toBeInstanceOf(Date);
  });

  it('records each counter a job returns, zero included', async () => {
    await withJobRun(db, 'enrich', async () => ({ counters: { episodes_added: 3, episodes_updated: 0 } }));
    const [run] = await runs();
    expect(await db.select().from(jobRunCounts).orderBy(jobRunCounts.counter)).toEqual([
      { jobRunId: run!.id, counter: 'episodes_added', value: 3 },
      { jobRunId: run!.id, counter: 'episodes_updated', value: 0 },
    ]);
  });

  it('rejects a counter twice, a negative value, an unknown counter and an unknown run', async () => {
    await withJobRun(db, 'enrich', async () => ({ counters: { episodes_added: 1 } }));
    const [run] = await runs();
    const insert = (values: Partial<typeof jobRunCounts.$inferInsert>) =>
      db.insert(jobRunCounts).values({ jobRunId: run!.id, counter: 'episodes_updated', value: 1, ...values });
    await expect(insert({ counter: 'episodes_added' })).rejects.toMatchObject({ cause: { code: '23505' } });
    await expect(insert({ value: -1 })).rejects.toMatchObject({ cause: { code: '23514' } });
    await expect(insert({ counter: 'titles_added' as never })).rejects.toMatchObject({ cause: { code: '22P02' } });
    // The policy asks for the run first. Past it, the key does
    await expect(insert({ jobRunId: run!.id + 1 })).rejects.toMatchObject({ cause: { code: '42501' } });
    const unknown = { jobRunId: run!.id + 1, counter: 'episodes_updated' as const, value: 1 };
    await expect(instanceDb().insert(jobRunCounts).values(unknown)).rejects.toMatchObject({ cause: { code: '23503' } });
    await insert({});
  });

  it('accepts each outcome with the end and error that go with it, and no other', async () => {
    const insert = (values: Partial<typeof jobRuns.$inferInsert>) => db.insert(jobRuns).values({ jobName: 'sync', ...values });
    const finishedAt = new Date();
    await insert({});
    await insert({ outcome: 'succeeded', finishedAt });
    await insert({ outcome: 'failed', finishedAt, error: 'upstream unavailable' });
    for (const misuse of [
      { finishedAt },
      { error: 'upstream unavailable' },
      { outcome: 'succeeded' },
      { outcome: 'succeeded', finishedAt, error: 'upstream unavailable' },
      { outcome: 'failed', finishedAt },
      { outcome: 'failed', error: 'upstream unavailable' },
    ] as const) {
      await expect(insert(misuse)).rejects.toMatchObject({ cause: { code: '23514' } });
    }
    expect(await runs()).toHaveLength(3);
  });

  it('records a failure that has no text', async () => {
    await expect(withJobRun(db, 'sync', () => Promise.reject(new Error()))).rejects.toThrow();
    expect(await runs()).toMatchObject([{ outcome: 'failed', error: '' }]);
  });

  it('records a success without counts', async () => {
    await withJobRun(db, 'noop', async () => {});
    expect(await runs()).toMatchObject([{ outcome: 'succeeded', rowsRead: 0, rowsWritten: 0, rowsSkipped: 0 }]);
  });

  it('records a failure and rethrows', async () => {
    const failure = new Error('upstream unavailable');
    await expect(withJobRun(db, 'sync', () => Promise.reject(failure))).rejects.toBe(failure);
    const [run] = await runs();
    expect(run).toMatchObject({ outcome: 'failed', error: 'upstream unavailable' });
    expect(run!.finishedAt).toBeInstanceOf(Date);
  });

  it("records PostgreSQL's reason for a failed query", async () => {
    const insert = () => db.insert(titleSources).values({ titleId: 'tt0000000', source: 'library' });
    await expect(withJobRun(db, 'sync', async () => void (await insert()))).rejects.toThrow();
    const [run] = await runs();
    expect(run!.error).toContain('violates foreign key constraint');
    expect(run!.error).not.toContain('tt0000000');
  });
});

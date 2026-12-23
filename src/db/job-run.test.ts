import { describe, expect, it } from 'vitest';
import { withJobRun } from './job-run.js';
import { jobRuns, titleSources } from './schema/index.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();
const runs = () => db.select().from(jobRuns);

describe('withJobRun', () => {
  it('records a success with its counts', async () => {
    await withJobRun('sync', async () => ({ rowsRead: 3, rowsWritten: 2, rowsSkipped: 1 }));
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

  it('records a success without counts', async () => {
    await withJobRun('noop', async () => {});
    expect(await runs()).toMatchObject([{ outcome: 'succeeded', rowsRead: 0, rowsWritten: 0, rowsSkipped: 0 }]);
  });

  it('records a failure and rethrows', async () => {
    const failure = new Error('upstream unavailable');
    await expect(withJobRun('sync', () => Promise.reject(failure))).rejects.toBe(failure);
    const [run] = await runs();
    expect(run).toMatchObject({ outcome: 'failed', error: 'upstream unavailable' });
    expect(run!.finishedAt).toBeInstanceOf(Date);
  });

  it("records PostgreSQL's reason for a failed query", async () => {
    const insert = () => db.insert(titleSources).values({ titleId: 'tt0000000', source: 'library' });
    await expect(withJobRun('sync', async () => void (await insert()))).rejects.toThrow();
    const [run] = await runs();
    expect(run!.error).toContain('violates foreign key constraint');
    expect(run!.error).not.toContain('tt0000000');
  });
});

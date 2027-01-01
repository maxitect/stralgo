import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  claimRequest,
  finishRequest,
  hasWaitingRequest,
  SYNC_AGAIN,
  SYNC_FINISHED,
  syncAfterFinish,
} from '../db/job-requests.js';
import { jobRequests, jobRuns, libraryItems, librarySnapshots } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { params } from '../engine/params.js';
import { fetchLibrary, libraryItemSchema } from '../sources/stremio.js';
import { jobs } from './registry.js';

const db = useTestDb();

vi.mock(import('../sources/stremio.js'), async (original) => ({ ...(await original()), fetchLibrary: vi.fn() }));

const load = (file: string) =>
  z.array(libraryItemSchema).parse(JSON.parse(readFileSync(`fixtures/stremio/${file}`, 'utf8')));
const today = load('library.json');
// `finished` was played to its end since `today`
const nextDay = load('library-next-day.json');
const finished = 'tt9900006';
const MINUTE = 60_000;
const wait = params.finished_sync_wait_minutes * MINUTE;
const again = params.finished_sync_again_minutes * MINUTE;

const libraryIs = (items: typeof today) => vi.mocked(fetchLibrary).mockResolvedValue(items);
const requests = () => db.select().from(jobRequests);
const syncs = async () => (await db.select().from(jobRuns)).map(({ jobName, outcome }) => `${jobName} ${outcome}`);
const snapshotsOf = (titleId: string) => db.$count(librarySnapshots, eq(librarySnapshots.titleId, titleId));

/** What the scheduler does with the request that is due then, if any. */
async function schedulerAt(now: Date) {
  const request = await claimRequest(now, 'none', 'queue');
  if (!request) return undefined;
  await jobs[request.jobName]!([request.argument], db).finally(() => finishRequest(request.id));
  return request.jobName;
}

beforeEach(async () => {
  vi.stubEnv('STREMIO_AUTH_KEY', 'dummy-key');
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  libraryIs(today);
  await jobs.sync!([], db);
  await db.delete(jobRuns);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('a finished title a player told of', () => {
  it('is found by one sync, and not once more by the daily one', async () => {
    const told = new Date();
    await syncAfterFinish(db, finished, told);
    libraryIs(nextDay);
    expect(await schedulerAt(told)).toBeUndefined();
    expect(await schedulerAt(new Date(told.getTime() + wait))).toBe(SYNC_FINISHED);

    expect(await snapshotsOf(finished)).toBe(2);
    expect(await syncs()).toEqual(['sync succeeded']);
    // Nothing is left that says when it was finished
    expect(await requests()).toEqual([]);

    const items = await db.select().from(libraryItems);
    await jobs.sync!([], db);
    expect(await snapshotsOf(finished)).toBe(2);
    expect(await db.select().from(libraryItems)).toEqual(items);
  });

  it('is looked for once more when the library had nothing new of it, and then left to the daily run', async () => {
    const told = new Date();
    await syncAfterFinish(db, finished, told);
    // Another title changed meanwhile: that says nothing of this one
    libraryIs(nextDay.map((item) => (item._id === finished ? today.find(({ _id }) => _id === finished)! : item)));
    expect(await schedulerAt(new Date(told.getTime() + wait))).toBe(SYNC_FINISHED);
    const [second, ...others] = await requests();
    expect(others).toEqual([]);
    expect(second).toMatchObject({ jobName: SYNC_AGAIN, argument: finished, startedAt: null });
    expect(second!.notBefore!.getTime()).toBeGreaterThanOrEqual(told.getTime() + again);

    expect(await schedulerAt(new Date(Date.now() + again))).toBe(SYNC_AGAIN);
    expect(await requests()).toEqual([]);
    expect(await syncs()).toEqual(['sync succeeded', 'sync succeeded']);

    libraryIs(nextDay);
    await jobs.sync!([], db);
    expect(await snapshotsOf(finished)).toBe(2);
  });

  it('is not looked for again when another sync found it first', async () => {
    const told = new Date();
    await syncAfterFinish(db, finished, told);
    libraryIs(nextDay);
    await jobs.sync!([], db);
    expect(await schedulerAt(new Date(told.getTime() + wait))).toBe(SYNC_FINISHED);
    expect(await requests()).toEqual([]);
    expect(await snapshotsOf(finished)).toBe(2);
  });

  it('is looked for once more after Stremio did not answer', async () => {
    const told = new Date();
    await syncAfterFinish(db, finished, told);
    vi.mocked(fetchLibrary).mockRejectedValue(new Error('no answer'));
    await expect(schedulerAt(new Date(told.getTime() + wait))).rejects.toThrow('no answer');
    expect((await requests()).map(({ jobName }) => jobName)).toEqual([SYNC_AGAIN]);
    await expect(schedulerAt(new Date(Date.now() + again))).rejects.toThrow('no answer');
    expect(await requests()).toEqual([]);
  });

  it('waits for a chain that is close, and is looked for with the next one when its process died', async () => {
    const told = new Date();
    await syncAfterFinish(db, 'tt9900015', told);
    const due = new Date(told.getTime() + wait);
    expect(await hasWaitingRequest(due, 'all', 'queue')).toBe(false);
    expect(await hasWaitingRequest(due, 'answers', 'queue')).toBe(true);
    await claimRequest(due);

    await syncAfterFinish(db, finished, told);
    libraryIs(nextDay);
    await schedulerAt(due);
    expect(await requests()).toEqual([]);
    expect([await snapshotsOf(finished), await snapshotsOf('tt9900015')]).toEqual([2, 2]);
  });

  it('shares one look, and one second look, with others finished close to it', async () => {
    const told = new Date();
    for (const [i, titleId] of [finished, 'tt9900015', 'tt9900001'].entries()) {
      await syncAfterFinish(db, titleId, new Date(told.getTime() + i * MINUTE));
    }
    libraryIs(nextDay.map((item) => (item._id === finished ? item : today.find(({ _id }) => _id === item._id) ?? item)));
    expect(await schedulerAt(new Date(told.getTime() + wait))).toBe(SYNC_FINISHED);
    expect((await requests()).map(({ jobName }) => jobName)).toEqual([SYNC_AGAIN, SYNC_AGAIN]);
    const later = new Date(Date.now() + again);
    expect(await schedulerAt(later)).toBe(SYNC_AGAIN);
    expect(await schedulerAt(later)).toBeUndefined();
    expect(await requests()).toEqual([]);
    expect(await syncs()).toEqual(['sync succeeded', 'sync succeeded']);
  });

  it('is left to the daily run once the players had their syncs of the day', async () => {
    const run = { jobName: 'sync', outcome: 'succeeded', finishedAt: new Date() } as const;
    const old = { ...run, startedAt: new Date(Date.now() - 25 * 60 * MINUTE) };
    await db.insert(jobRuns).values([old, ...Array.from({ length: params.finished_syncs_per_day - 1 }, () => run)]);
    vi.mocked(fetchLibrary).mockClear();
    for (const calls of [1, 1]) {
      const told = new Date();
      await syncAfterFinish(db, 'tt9900015', told);
      expect(await schedulerAt(new Date(told.getTime() + wait))).toBe(SYNC_FINISHED);
      expect(fetchLibrary).toHaveBeenCalledTimes(calls);
      await db.delete(jobRequests).where(eq(jobRequests.jobName, SYNC_AGAIN));
      expect(await requests()).toEqual([]);
    }
    await jobs.sync!([], db);
    expect(fetchLibrary).toHaveBeenCalledTimes(2);
  });
});

it('finds with the daily run what no player told of', async () => {
  libraryIs(nextDay);
  await jobs.sync!([], db);
  expect(await snapshotsOf(finished)).toBe(2);
  expect(await requests()).toEqual([]);
});

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { params } from '../engine/params.js';
import { bringAfterLove, claimRequest, finishRequest, hasWaitingRequest, requestJob } from './job-requests.js';
import { jobRequests } from './schema/index.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();

it('keeps one waiting request of a job and argument, also when asked twice at once', async () => {
  await Promise.all([requestJob(db, 'rebuild'), requestJob(db, 'rebuild'), requestJob(db, 'rebuild', 'other')]);
  expect(await db.select().from(jobRequests)).toHaveLength(2);
  await expect(db.insert(jobRequests).values({ jobName: 'rebuild' })).rejects.toMatchObject({ cause: { code: '23505' } });
});

it('hands a request to one of two schedulers, and takes a new one while it runs', async () => {
  await requestJob(db, 'rebuild');
  const claimed = await Promise.all([claimRequest(), claimRequest()]);
  expect(claimed.filter(Boolean)).toHaveLength(1);
  // Never finished, as when the process dies: it is not handed out again, and does not hold up the next
  expect(await hasWaitingRequest()).toBe(false);
  await requestJob(db, 'rebuild');
  const next = await claimRequest();
  expect(next).toMatchObject({ jobName: 'rebuild', argument: '' });
  await finishRequest(next!.id);
  expect(await claimRequest()).toBeUndefined();
});

it('rejects a request that finished and never started', async () => {
  await expect(db.insert(jobRequests).values({ jobName: 'rebuild', finishedAt: new Date() })).rejects.toMatchObject({
    cause: { code: '23514' },
  });
});

describe('a loved person', () => {
  const brings = () => db.$count(jobRequests, sql`${jobRequests.jobName} = 'bring'`);

  it('is brought in once a week, however often the answer is given or changed', async () => {
    await bringAfterLove(db, 7);
    await finishRequest((await claimRequest())!.id);
    await bringAfterLove(db, 7);
    expect(await brings()).toBe(1);
    await db.update(jobRequests).set({ requestedAt: sql`now() - interval '8 days'` });
    await bringAfterLove(db, 7);
    expect(await brings()).toBe(2);
  });

  it('waits for the weekly run past the limit of a day', async () => {
    for (let id = 1; id <= params.brings_per_day + 5; id++) await bringAfterLove(db, id);
    expect(await brings()).toBe(params.brings_per_day);
    await db.update(jobRequests).set({ requestedAt: sql`now() - interval '25 hours'` });
    await bringAfterLove(db, 9999);
    expect(await brings()).toBe(params.brings_per_day + 1);
  });

  it('lets a lookup and an addition go first', async () => {
    for (const id of [1, 2]) await bringAfterLove(db, id);
    await requestJob(db, 'lookup', '1');
    await requestJob(db, 'add', '1');
    const order = [];
    for (let i = 0; i < 4; i++) order.push((await claimRequest(new Date(), 'none', 'page'))!.jobName);
    expect(order).toEqual(['lookup', 'add', 'bring', 'bring']);
  });
});

it('holds the vectors of added titles before a chain, as it does a rebuild', async () => {
  await requestJob(db, 'embed-added', 'tt1');
  expect(await hasWaitingRequest(new Date(), 'all', 'queue')).toBe(false);
  expect(await claimRequest(new Date(), 'all', 'queue')).toBeUndefined();
  expect(await claimRequest(new Date(), 'answers', 'queue')).toMatchObject({ jobName: 'embed-added' });
});

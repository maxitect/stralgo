import { expect, it } from 'vitest';
import { claimRequest, finishRequest, hasWaitingRequest, requestJob } from './job-requests.js';
import { jobRequests } from './schema/index.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();

it('keeps one waiting request of a job and argument, also when asked twice at once', async () => {
  await Promise.all([requestJob('rebuild'), requestJob('rebuild'), requestJob('rebuild', 'other')]);
  expect(await db.select().from(jobRequests)).toHaveLength(2);
  await expect(db.insert(jobRequests).values({ jobName: 'rebuild' })).rejects.toMatchObject({ cause: { code: '23505' } });
});

it('hands a request to one of two schedulers, and takes a new one while it runs', async () => {
  await requestJob('rebuild');
  const claimed = await Promise.all([claimRequest(), claimRequest()]);
  expect(claimed.filter(Boolean)).toHaveLength(1);
  // Never finished, as when the process dies: it is not handed out again, and does not hold up the next
  expect(await hasWaitingRequest()).toBe(false);
  await requestJob('rebuild');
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

import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from './auth/test-session.js';
import { configSchema } from './config.js';
import { claimRequest, hasWaitingRequest, rebuildAfterAnswers, requestJob } from './db/job-requests.js';
import { withJobRun } from './db/job-run.js';
import { latestSucceededRun } from './db/latest-run.js';
import { jobRequests, jobRuns, librarySnapshots, recommendationItems, recommendationRuns, titles } from './db/schema/index.js';
import { useTestDb } from './db/test-db.js';
import { ensureViewers } from './db/viewers.js';
import { params } from './engine/params.js';
import { chainHeads, rebuildHold, scheduleWith, startScheduler } from './schedule.js';

const db = useTestDb();

const curator = { enabled: true, runtime: 'api' } as const;
const dossierRefresh = curator;
const categories = { enabled: false, runtime: 'api', maxPerRunUsd: 1, maxPerMonthUsd: 1 } as const;
const chains = scheduleWith({}, { curator, dossierRefresh, categories });
const film = 'tt9900001';
const wait = params.answers_rebuild_wait_minutes * 60_000;

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await db.insert(titles).values({ imdbId: film, name: 'First Film', type: 'movie' });
});

// Every answer also asks for `mark-watched`, much sooner: `jobs/send-likes.test.ts` tries that
const requests = async () => (await db.select().from(jobRequests)).filter(({ jobName }) => jobName !== 'mark-watched');
async function answered(now?: Date) {
  await rebuildAfterAnswers(db, now);
  await db.delete(jobRequests).where(eq(jobRequests.jobName, 'mark-watched'));
}

describe('the hours a requested rebuild is held', () => {
  // 2026-12-23 is a Wednesday, 2026-12-27 a Sunday; London is UTC then
  const at = (time: string, day = '2026-12-23') => rebuildHold(chains, 'Europe/London', new Date(`${day}T${time}:00Z`));

  it('holds every one just before a chain, and those from answers for a while after it', () => {
    expect(at('12:00')).toBe('none');
    expect(at('04:59')).toBe('none');
    expect(at('05:00')).toBe('all');
    expect(at('06:00')).toBe('all');
    expect(at('06:20')).toBe('answers');
    expect(at('07:14')).toBe('answers');
    expect(at('07:15')).toBe('none');
  });

  it('holds none for the backfill, which can wait', () => {
    expect(chains.some((chain) => chain.background)).toBe(true);
    expect(at('08:45')).toBe('none');
    expect(at('09:10')).toBe('none');
  });

  it('also holds around the Sunday chains, the dossier refresh and the curator among them', () => {
    expect(at('04:30', '2026-12-27')).toBe('all');
    // Half an hour before the curator
    expect(at('06:00', '2026-12-27')).toBe('all');
    expect(at('07:15', '2026-12-27')).toBe('answers');
    expect(at('08:00', '2026-12-27')).toBe('none');
  });

  it('keeps a held rebuild waiting, without holding up another job', async () => {
    const now = new Date();
    await answered(new Date(now.getTime() - 2 * wait));
    await requestJob(db, 'dossier-draft', 'alex');

    expect((await claimRequest(now, 'answers'))?.jobName).toBe('dossier-draft');
    expect(await claimRequest(now, 'answers')).toBeUndefined();
    expect(await hasWaitingRequest(now, 'all')).toBe(false);
    expect((await claimRequest(now, 'none'))?.jobName).toBe('rebuild');
  });
});

describe('a run of answers', () => {
  it('gives one rebuild, only once the wait after the last answer is over', async () => {
    const start = Date.now();
    for (const minutes of [0, 1, 20]) await answered(new Date(start + minutes * 60_000));
    expect(await requests()).toHaveLength(1);

    expect(await claimRequest(new Date(start + wait))).toBeUndefined();
    expect((await claimRequest(new Date(start + 20 * 60_000 + wait)))?.jobName).toBe('rebuild');
    expect(await claimRequest(new Date(start + 10 * wait))).toBeUndefined();
  });

  it('does not put off a rebuild that was asked for with Apply now, which in turn takes the answers with it', async () => {
    await requestJob(db, 'rebuild');
    await answered();
    expect(await claimRequest()).toBeDefined();
    expect(await claimRequest(new Date(Date.now() + 2 * wait))).toBeUndefined();

    await answered();
    await requestJob(db, 'rebuild');
    expect(await claimRequest()).toBeDefined();
    expect(await claimRequest(new Date(Date.now() + 2 * wait))).toBeUndefined();
  });

  const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }], region: 'GB' });
  const app = async () => {
    await ensureViewers(db, config);
    await db.insert(librarySnapshots).values({
      titleId: film,
      name: film,
      stremioType: 'movie',
      removed: false,
      temp: false,
      mtime: new Date(Date.UTC(2026, 0, 1)),
      lastWatched: new Date(Date.UTC(2026, 0, 1)),
      timeWatched: 100,
      timeOffset: 0,
      duration: 100,
      overallTimeWatched: 100,
      timesWatched: 1,
      flaggedWatched: 1,
    });
    const hono = signedInApp({ token: 'a'.repeat(64), config });
    return async (path: string, json: unknown) => {
      const response = await hono.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(json),
      });
      expect(response.status, `${path} ${JSON.stringify(json)}`).toBeLessThan(300);
    };
  };

  it('is asked for by ratings, tastes, who watched, labels and Not for me', async () => {
    const post = await app();
    const answers: [string, unknown][] = [
      ['/api/rate/alex', { title: film, opinion: 'liked', at: Date.now() }],
      ['/api/rate/alex', { title: film, opinion: null, at: Date.now() }],
      ['/api/tastes/alex', { subject: 'c:horror', answer: 'never', at: Date.now() }],
      ['/api/who', { title: film, viewers: ['alex'] }],
      ['/api/who/undo', { title: film }],
      ['/api/label', { title: film, viewers: ['sam'], seen: false }],
      ['/api/dismiss', { title: film, us: true }],
    ];
    for (const [path, body] of answers) {
      await db.delete(jobRequests);
      await post(path, body);
      expect((await requests()).map(({ jobName, notBefore }) => [jobName, !!notBefore]), path).toEqual([['rebuild', true]]);
    }
  });

  it('is not asked for by a skip, nor by a verdict or anything that was not stored', async () => {
    const post = await app();
    const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
    await db.insert(recommendationItems).values({ runId: run!.id, rowId: 'because', rank: 1, titleId: film, reason: 'x' });

    await post('/api/rate/alex', { title: film, opinion: 'skip', at: Date.now() });
    await post('/api/tastes/alex', { subject: 'c:horror', answer: 'skip', at: Date.now() });
    await post('/api/verdicts/alex', { card: `${run!.id}:${film}`, verdict: 'yes', at: Date.now() });

    expect(await requests()).toEqual([]);
  });
});

describe('the scheduler and a requested rebuild', () => {
  // Every chain half a day away, so that the clock of the run holds nothing
  const hour = (Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }).format(new Date())) + 12) % 24;
  const time = `${String(hour).padStart(2, '0')}:00`;
  const far = {
    timezone: 'UTC',
    curator: { enabled: false, runtime: 'api' } as const,
    dossierRefresh: { enabled: false, runtime: 'api' } as const,
    categories,
    schedule: Object.fromEntries(chainHeads().map((head) => [head, time])),
  };

  async function scheduled(rebuild: () => Promise<void>, others: Record<string, () => Promise<void>> = {}) {
    const idle = async () => {};
    const names = ['sync', 'enrich', 'expand', 'embed', 'ratings', 'backup'];
    const ran: string[] = [];
    const jobs = {
      ...Object.fromEntries(names.map((name) => [name, idle])),
      ...others,
      rebuild: async () => {
        ran.push('rebuild');
        await rebuild();
      },
    };
    const scheduler = await startScheduler(db, far, jobs, new Date(), 5);
    await scheduler.caughtUp;
    ran.length = 0;
    return { ran, stop: scheduler.stop };
  }
  // The default second is not enough on a machine that runs other test files beside this one
  const patient = { timeout: 10_000 };
  const finished = async (count: number) =>
    vi.waitFor(async () => expect((await requests()).filter((one) => one.finishedAt)).toHaveLength(count), patient);
  const pause = () => new Promise((resolve) => setTimeout(resolve, 60));

  it('runs once for two requests, after the job that is running', async () => {
    const order: string[] = [];
    let release!: () => void;
    const busy = new Promise<void>((resolve) => (release = resolve));
    const scheduler = await scheduled(async () => void order.push('rebuild'), {
      'dossier-refresh': async () => {
        await busy;
        order.push('other');
      },
    });
    // The catch-up at the start ran one of its own
    order.length = 0;
    await requestJob(db, 'dossier-refresh', 'alex');
    await vi.waitFor(async () => expect((await requests())[0]!.startedAt).not.toBeNull(), patient);
    await requestJob(db, 'rebuild');
    await requestJob(db, 'rebuild');
    await pause();
    expect(order).toEqual([]);
    release();
    await finished(2);
    await pause();
    scheduler.stop();
    expect(order).toEqual(['other', 'rebuild']);
  });

  it('runs none with no request', async () => {
    const scheduler = await scheduled(async () => {});
    await pause();
    scheduler.stop();
    expect(scheduler.ran).toEqual([]);
  });

  it('records a run that fails, and leaves the last good rows the latest', async () => {
    const [good] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
    const scheduler = await scheduled(() =>
      withJobRun(db, 'rebuild', async () => {
        throw new Error('no title to place');
      }),
    );
    await requestJob(db, 'rebuild');
    await finished(1);
    scheduler.stop();

    expect((await db.select().from(jobRuns)).filter((run) => run.jobName === 'rebuild').at(-1)?.outcome).toBe('failed');
    expect((await latestSucceededRun(db))?.id).toBe(good!.id);
  });
});

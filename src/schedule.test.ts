import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from './config.js';
import { saveChoice } from './db/ai-settings.js';
import { claimRequest, hasWaitingRequest, requestJob } from './db/job-requests.js';
import { curatorTraceCalls, curatorTraces, jobRequests, jobRuns } from './db/schema/index.js';
import { useTestDb } from './db/test-db.js';
import { jobs as registry } from './jobs/registry.js';
import { chainPassed, chainQueue, lastDue, nextRun, schedule, scheduleWith, startScheduler } from './schedule.js';

const db = useTestDb();

// 10:00 in London: both of today's times have passed, at 05:30 and 06:15 UTC
const NOW = new Date('2026-12-23T10:00:00Z');
const curatorOff = { enabled: false, runtime: 'api' } as const;
const off = { curator: curatorOff, dossierRefresh: curatorOff, categories: { ...curatorOff, maxPerRunUsd: 1, maxPerMonthUsd: 1 } };
const london = { timezone: 'Europe/London', schedule: {}, ...off };

// The default second is not enough on a machine that runs other test files beside this one
const patient = { timeout: 10_000 };
const ran: string[] = [];
const fakeJobs = (failing?: string) =>
  Object.fromEntries(
    schedule.flatMap((chain) => chain.jobs).map((entry) => {
      const name = entry.split(' ')[0]!;
      return [
        name,
        async (args: string[]) => {
          ran.push([name, ...args].join(' '));
          if (name === failing) throw new Error('upstream is down');
        },
      ];
    }),
  );

const DAILY = ['sync', 'enrich', 'expand tmdb_related', 'outside', 'embed'];
const WEEKLY = 'expand tmdb_discover tmdb_trending people';
const SUNDAY = [WEEKLY, 'embed'];
const [DAILY_CHAIN, RATINGS_CHAIN, , , CATEGORIES_CHAIN, REBUILD_CHAIN, WEEKLY_CHAIN, CURATOR_CHAIN, BACKUP_CHAIN] = schedule;
const at = (time: string) => ({ at: time });

const record = (jobName: string, startedAt: string, outcome: 'running' | 'succeeded' | 'failed' = 'succeeded') =>
  db.insert(jobRuns).values({
    jobName,
    startedAt: new Date(startedAt),
    finishedAt: outcome === 'running' ? null : new Date(startedAt),
    outcome,
    error: outcome === 'failed' ? 'upstream unavailable' : null,
  });

async function start(now = NOW) {
  const scheduler = await startScheduler(db, london, fakeJobs(), now);
  await scheduler.caughtUp;
  scheduler.stop();
}

beforeEach(() => {
  ran.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the table', () => {
  it('holds the 05:30 chain, ratings at 05:45, IMDb genres at 05:50, those of Wikidata and Wikipedia at 05:52, categories at 05:55, rebuild at 06:15, and on Sundays expand at 06:00 curator at 06:30, backup at 07:00 and the experiments at 07:15', () => {
    expect(schedule).toEqual([
      { at: '05:30', jobs: DAILY },
      { at: '05:45', jobs: ['ratings'] },
      { at: '05:50', jobs: ['imdb-genres'] },
      { at: '05:52', noCatchUp: true, jobs: ['wiki-genres'] },
      { at: '05:55', once: true, jobs: ['categories'] },
      { at: '06:15', jobs: ['rebuild'] },
      { at: '06:00', weekday: 'SUN', jobs: SUNDAY },
      { at: '06:30', weekday: 'SUN', once: true, jobs: ['curator'] },
      { at: '07:00', weekday: 'SUN', jobs: ['backup'] },
      { at: '07:15', weekday: 'SUN', noCatchUp: true, background: true, jobs: ['experiments'] },
      { at: '05:00', weekday: 'SUN', noCatchUp: true, jobs: ['dossier-refresh'] },
      { at: '08:30', noCatchUp: true, background: true, jobs: ['push'] },
      { at: '08:55', noCatchUp: true, background: true, jobs: ['prune-lookups'] },
      { at: '09:00', noCatchUp: true, background: true, jobs: ['backfill'] },
    ]);
    for (const entry of schedule.flatMap((chain) => chain.jobs)) expect(registry).toHaveProperty(entry.split(' ')[0]!);
  });

  it('takes a chain time from the configuration', () => {
    expect(scheduleWith({ rebuild: '07:00' }, off).map((chain) => chain.at)).toEqual(['05:30', '05:45', '05:50', '05:52', '07:00', '06:00', '07:00', '07:15', '08:30', '08:55', '09:00']);
    expect(scheduleWith({ expand: '03:00' }, off).map((chain) => chain.at)).toEqual(['05:30', '05:45', '05:50', '05:52', '06:15', '03:00', '07:00', '07:15', '08:30', '08:55', '09:00']);
    expect(scheduleWith({ backup: '08:00' }, off).map((chain) => chain.at)).toEqual(['05:30', '05:45', '05:50', '05:52', '06:15', '06:00', '08:00', '07:15', '08:30', '08:55', '09:00']);
  });

  it('rejects a time for a job that starts no chain', () => {
    expect(() => scheduleWith({ enrich: '07:00' }, off)).toThrow('schedule.enrich starts no chain');
  });

  it('rejects a time that is not HH:MM', () => {
    const config = { viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB', schedule: { rebuild: '7:00' } };
    expect(() => configSchema.parse(config)).toThrow('HH:MM');
  });
});

describe('times', () => {
  it('differ between zones by the zone offset', () => {
    const inLondon = nextRun(at('05:30'), 'Europe/London', NOW);
    const inNewYork = nextRun(at('05:30'), 'America/New_York', NOW);
    expect(inLondon.toISOString()).toBe('2026-12-24T05:30:00.000Z');
    expect(inNewYork.toISOString()).toBe('2026-12-23T10:30:00.000Z');
    expect(nextRun(at('05:30'), 'America/New_York', new Date('2026-12-23T11:00:00Z')).getTime() - inLondon.getTime()).toBe(
      5 * 3_600_000,
    );
  });

  it('keep the local time across a daylight saving change', () => {
    expect(nextRun(at('05:30'), 'Europe/London', new Date('2027-03-27T12:00:00Z')).toISOString()).toBe(
      '2027-03-28T04:30:00.000Z',
    );
  });

  it('give the last due time before now', () => {
    expect(lastDue(at('06:15'), 'Europe/London', NOW).toISOString()).toBe('2026-12-23T06:15:00.000Z');
  });

  it('tell of a chain that came due since a time, also one that can wait', () => {
    const push = [{ ...at('08:30'), background: true as const, jobs: ['push'] }];
    const passed = (from: string, to: string) =>
      chainPassed(push, 'UTC', new Date(`2026-12-23T${from}:00Z`), new Date(`2026-12-23T${to}:00Z`));
    expect(passed('08:00', '08:29')).toBe(false);
    expect(passed('08:00', '08:30')).toBe(true);
    expect(passed('08:30', '09:00')).toBe(false);
  });
});

describe('the Sunday chain', () => {
  it('is due on Sundays only', () => {
    // 2026-12-23 is a Wednesday
    expect(lastDue(WEEKLY_CHAIN!, 'Europe/London', NOW).toISOString()).toBe('2026-12-20T06:00:00.000Z');
    expect(nextRun(WEEKLY_CHAIN!, 'Europe/London', NOW).toISOString()).toBe('2026-12-27T06:00:00.000Z');
  });
});

describe('the backup', () => {
  it('runs once a week, on Sunday in the configured timezone', () => {
    const first = nextRun(BACKUP_CHAIN!, 'America/New_York', NOW);
    expect(first.toISOString()).toBe('2026-12-27T12:00:00.000Z');
    expect(nextRun(BACKUP_CHAIN!, 'America/New_York', first).toISOString()).toBe('2027-01-03T12:00:00.000Z');
    expect(schedule.flatMap((chain) => chain.jobs).filter((job) => job === 'backup')).toHaveLength(1);
  });
});

describe('a chain', () => {
  const [daily, rebuild] = [DAILY_CHAIN, REBUILD_CHAIN];

  it('skips the rest after a failed job, and the next chain still runs', async () => {
    const run = chainQueue(fakeJobs('sync'));
    void run(daily!);
    await run(rebuild!);
    expect(ran).toEqual(['sync', 'rebuild']);
  });

  it('grows the catalogue and rebuilds although no title can be embedded', async () => {
    const run = chainQueue(fakeJobs('embed'));
    await Promise.all([run(daily!), run(rebuild!), run(WEEKLY_CHAIN!)]);
    expect(ran).toEqual([...DAILY, 'rebuild', ...SUNDAY]);
  });

  it('of ratings fails alone: the daily chain and rebuild still run', async () => {
    const run = chainQueue(fakeJobs('ratings'));
    await Promise.all([run(daily!), run(RATINGS_CHAIN!), run(rebuild!)]);
    expect(ran).toEqual([...DAILY, 'ratings', 'rebuild']);
  });

  it('runs one at a time, and is not queued twice', async () => {
    const run = chainQueue(fakeJobs());
    await Promise.all([run(daily!), run(rebuild!), run(daily!), run(rebuild!)]);
    expect(ran).toEqual([...DAILY, 'rebuild']);
  });
});

describe('the curator', () => {
  const config = (curator: object, timezone = 'Europe/London') =>
    configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB', timezone, curator });
  const curatorChain = (curator: object, times = {}) =>
    scheduleWith(times, config(curator)).filter((chain) => chain.jobs.includes('curator'));

  it.each([
    ['Europe/London', '2026-12-27T06:30:00.000Z'],
    ['America/New_York', '2026-12-27T11:30:00.000Z'],
  ])('runs on Sunday at 06:30 in %s', (timezone, first) => {
    const [chain] = curatorChain({ enabled: true });
    expect(nextRun(chain!, timezone, NOW).toISOString()).toBe(first);
  });

  it.each([
    ['the runtime left out', { enabled: true }, 1],
    ['the runtime api', { enabled: true, runtime: 'api' }, 1],
    ['the runtime host', { enabled: true, runtime: 'host' }, 0],
    ['the curator off', { enabled: false, runtime: 'api' }, 0],
    ['no curator field', {}, 0],
  ])('is scheduled as configured with %s', (_case, curator, entries) => {
    expect(curatorChain(curator)).toHaveLength(entries);
  });

  it('takes its time from the configuration, also when it is not scheduled', () => {
    expect(curatorChain({ enabled: true }, { curator: '08:15' })[0]).toMatchObject({ at: '08:15', weekday: 'SUN' });
    expect(curatorChain({ enabled: false }, { curator: '08:15' })).toEqual([]);
  });

  const enabled = { ...london, curator: { enabled: true, runtime: 'api' } as const };
  const startEnabled = async (now = NOW) => {
    const scheduler = await startScheduler(db, enabled, fakeJobs('curator'), now);
    await scheduler.caughtUp;
    scheduler.stop();
    return ran.filter((job) => job === 'curator').length;
  };

  it('waits for its next Sunday when it has never run, while the other missed chains run', async () => {
    expect(await startEnabled()).toBe(0);
    expect(ran).toContain('rebuild');
  });

  it('runs at start-up when it has run before and its Sunday was missed', async () => {
    await record('curator', '2026-12-13T06:30:01Z');
    expect(await startEnabled()).toBe(1);
  });

  // 2026-12-20 is the Sunday before NOW. A run that may have been paid for is not repeated
  it.each(['succeeded', 'failed', 'running'] as const)('is not run again after a %s run of that week', async (outcome) => {
    await record(CURATOR_CHAIN!.jobs[0]!, '2026-12-20T06:30:01Z', outcome);
    expect(await startEnabled()).toBe(0);
    expect(await startEnabled(new Date('2026-12-26T23:00:00Z'))).toBe(0);
  });
});

describe('start-up', () => {
  const succeeded = async (day: string) => {
    for (const name of DAILY) await record(name, `${day}T05:30:01Z`);
    await record('ratings', `${day}T05:45:01Z`);
    await record('imdb-genres', `${day}T05:50:01Z`);
    await record('rebuild', `${day}T06:15:01Z`);
    // The Sunday before both days
    for (const name of SUNDAY) await record(name, '2026-12-20T06:00:01Z');
    await record('backup', '2026-12-20T07:00:01Z');
  };

  it('runs a chain missed while stopped once', async () => {
    await succeeded('2026-12-22');
    await start();
    expect(ran).toEqual([...DAILY, 'ratings', 'imdb-genres', 'rebuild']);
  });

  it('runs every chain of a new instance', async () => {
    await start();
    expect(ran).toEqual([...DAILY, 'ratings', 'imdb-genres', 'rebuild', ...SUNDAY, 'backup']);
  });

  it('runs nothing when the last due runs are recorded', async () => {
    await succeeded('2026-12-23');
    await start();
    expect(ran).toEqual([]);
  });

  it('runs only the chain that was missed', async () => {
    await succeeded('2026-12-22');
    // 05:40: the chain is due today, ratings and rebuild were last due yesterday
    await start(new Date('2026-12-23T05:40:00Z'));
    expect(ran).toEqual(DAILY);
  });

  it.each([
    ['the daily expand', 'expand tmdb_related', '2026-12-20T06:00:01Z', [...DAILY, 'ratings', 'imdb-genres', 'rebuild', ...SUNDAY, 'backup']],
    ['the Sunday expand', SUNDAY, '2026-12-23T05:30:01Z', [...DAILY, 'ratings', 'imdb-genres', 'rebuild', 'backup']],
    ['an expand from before it took sources', 'expand', '2026-12-23T05:30:01Z', [...DAILY, 'ratings', 'imdb-genres', 'rebuild', ...SUNDAY, 'backup']],
  ])('does not count %s as the other one', async (_case, job, startedAt, expected) => {
    for (const name of [job].flat()) await record(name, startedAt);
    await start();
    expect(ran).toEqual(expected);
  });

  it.each([
    ['killed during a job', 'running'],
    ['stopped between two jobs', undefined],
  ] as const)('runs a chain again when the process was %s', async (_case, outcome) => {
    await record('sync', '2026-12-23T05:30:01Z');
    if (outcome) await record('enrich', '2026-12-23T05:31:00Z', outcome);
    await record('ratings', '2026-12-23T05:45:01Z');
    await record('imdb-genres', '2026-12-23T05:50:01Z');
    await record('rebuild', '2026-12-23T06:15:01Z');
    for (const name of SUNDAY) await record(name, '2026-12-20T06:00:01Z');
    await record('backup', '2026-12-20T07:00:01Z');
    await start();
    expect(ran).toEqual(DAILY);
  });

  it('runs the Sunday chain again, and no other, when it was cut off', async () => {
    await succeeded('2026-12-23');
    await db.update(jobRuns).set({ outcome: 'running', finishedAt: null }).where(eq(jobRuns.jobName, WEEKLY));
    await start();
    expect(ran).toEqual(SUNDAY);
  });

  it('runs the Sunday chain again when it was cut off and the daily one has failed in the job they share', async () => {
    await succeeded('2026-12-23');
    await db.update(jobRuns).set({ outcome: 'running', finishedAt: null }).where(eq(jobRuns.jobName, WEEKLY));
    await record('embed', '2026-12-23T05:32:00Z', 'failed');
    await start();
    expect(ran).toEqual(SUNDAY);
  });

  it('leaves a failed chain until its next time', async () => {
    await record('sync', '2026-12-23T05:30:01Z', 'failed');
    await record('ratings', '2026-12-23T05:45:01Z');
    await record('imdb-genres', '2026-12-23T05:50:01Z');
    await record('rebuild', '2026-12-23T06:15:01Z');
    for (const name of SUNDAY) await record(name, '2026-12-20T06:00:01Z');
    await record('backup', '2026-12-20T07:00:01Z');
    await start();
    expect(ran).toEqual([]);
  });
});

describe('the dossier refresh', () => {
  const chainsOf = (refresh: boolean, times = {}) =>
    scheduleWith(times, { ...off, dossierRefresh: { enabled: refresh, runtime: 'api' } }).filter((chain) => chain.jobs.includes('dossier-refresh'));

  it('is scheduled only when switched on, on Sunday well before the curator', () => {
    expect(chainsOf(false)).toEqual([]);
    const [chain] = chainsOf(true);
    expect(nextRun(chain!, 'Europe/London', NOW).toISOString()).toBe('2026-12-27T05:00:00.000Z');
    expect(chainsOf(true, { 'dossier-refresh': '04:00' })[0]).toMatchObject({ at: '04:00', weekday: 'SUN' });
  });

  it('that fails leaves the curator its chain', async () => {
    const run = chainQueue(fakeJobs('dossier-refresh'));
    await Promise.all([run(chainsOf(true)[0]!), run(CURATOR_CHAIN!)]);
    expect(ran).toEqual(['dossier-refresh', 'curator']);
  });

  const on = { ...london, dossierRefresh: { enabled: true, runtime: 'api' } as const };

  it('is not run by a start of the scheduler, although its Sunday was missed and it has run before', async () => {
    await record('dossier-refresh', '2026-12-13T05:00:01Z');
    const scheduler = await startScheduler(db, on, fakeJobs(), NOW);
    await scheduler.caughtUp;
    scheduler.stop();
    expect(ran.join()).not.toContain('dossier-refresh');
    expect(ran).toContain('rebuild');
  });

  it('runs a requested job with its argument, once, one at a time', async () => {
    await requestJob(db, 'dossier-refresh', 'alex');
    await requestJob(db, 'dossier-refresh', 'alex');
    await requestJob(db, 'dossier-refresh', 'us');
    const asked: string[][] = [];
    let running = 0;
    const jobs = {
      ...fakeJobs(),
      'dossier-refresh': async (args: string[]) => {
        expect((running += 1)).toBe(1);
        await new Promise((resolve) => setTimeout(resolve, 20));
        asked.push(args);
        running -= 1;
      },
    };
    const scheduler = await startScheduler(db, on, jobs, NOW, 5);
    await vi.waitFor(async () => {
      expect((await db.select().from(jobRequests)).filter(({ finishedAt }) => finishedAt)).toHaveLength(2);
    }, patient);
    scheduler.stop();
    expect(asked).toEqual([['alex'], ['us']]);
  });

  it('keeps taking requests after one that fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await requestJob(db, 'no-such-job');
    await requestJob(db, 'dossier-refresh', 'alex');
    const scheduler = await startScheduler(db, on, fakeJobs(), NOW, 5);
    await vi.waitFor(() => expect(ran).toContain('dossier-refresh alex'), patient);
    scheduler.stop();
  });
});

describe('what a page waits for', () => {
  const later = async (done: () => boolean) => vi.waitFor(() => expect(done()).toBe(true), { timeout: 5000, interval: 20 });

  it('runs beside a chain, which it neither waits for nor delays', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const jobs = {
      ...fakeJobs(),
      // A chain that is still running
      sync: async () => {
        ran.push('sync started');
        await gate;
      },
      lookup: async ([id]: string[]) => void ran.push(`lookup ${id}`),
    };
    // Nothing ran today, so the daily chain is made up at once and blocks the queue
    const scheduler = await startScheduler(db, london, jobs, NOW, 20, 20);
    await later(() => ran.includes('sync started'));
    await requestJob(db, 'lookup', '7');
    await later(() => ran.includes('lookup 7'));
    expect(ran).not.toContain('enrich');
    release();
    await scheduler.caughtUp;
    scheduler.stop();
  });

  it('is left alone by the queue of the chains, and taken once', async () => {
    await requestJob(db, 'lookup', '1');
    expect(await hasWaitingRequest(new Date(), 'none', 'queue')).toBe(false);
    expect(await claimRequest(new Date(), 'none', 'queue')).toBeUndefined();
    expect(await claimRequest(new Date(), 'none', 'page')).toMatchObject({ jobName: 'lookup' });
    // A restart now finds it taken, and does not run it again
    expect(await claimRequest(new Date(), 'none', 'page')).toBeUndefined();
  });

  it('that waited through a restart still runs', async () => {
    await requestJob(db, 'lookup', '2');
    const scheduler = await startScheduler(db, london, { ...fakeJobs(), lookup: async ([id]) => void ran.push(`lookup ${id}`) }, NOW, 20, 20);
    await later(() => ran.includes('lookup 2'));
    await scheduler.caughtUp;
    scheduler.stop();
  });
});

describe('the categories', () => {
  const on = { ...london, categories: { ...off.categories, enabled: true } };
  const startOn = async () => {
    const scheduler = await startScheduler(db, on, fakeJobs(), NOW);
    await scheduler.caughtUp;
    scheduler.stop();
    return ran;
  };

  it('are judged only when switched on, after the genres and before the rows', () => {
    expect(scheduleWith({}, off)).not.toContainEqual(CATEGORIES_CHAIN);
    const jobs = scheduleWith({}, on).flatMap((chain) => chain.jobs);
    expect(jobs.slice(jobs.indexOf('imdb-genres'), jobs.indexOf('rebuild') + 1)).toEqual(['imdb-genres', 'wiki-genres', 'categories', 'rebuild']);
  });

  it('are not paid for by the start that switches them on', async () => {
    expect(await startOn()).not.toContain('categories');
    expect(ran).toContain('rebuild');
  });

  it('are made up for after an outage, before the rows', async () => {
    await record('categories', '2026-12-21T05:55:01Z');
    const all = await startOn();
    expect(all.indexOf('categories')).toBeGreaterThanOrEqual(0);
    expect(all.indexOf('categories')).toBeLessThan(all.indexOf('rebuild'));
  });

  it('that fail leave the rows their chain', async () => {
    const run = chainQueue(fakeJobs('categories'));
    await Promise.all([run(CATEGORIES_CHAIN!), run(REBUILD_CHAIN!)]);
    expect(ran).toEqual(['categories', 'rebuild']);
  });
});

describe('a choice made in the app', () => {
  const on = { enabled: true, runtime: 'api' } as const;
  const all = { ...london, curator: on, dossierRefresh: on, categories: { ...off.categories, enabled: true } };
  const heads = ['curator', 'dossier-refresh', 'categories'] as const;
  const features = { curator: 'curator', 'dossier-refresh': 'dossier_refresh', categories: 'categories' } as const;
  const realTimeout = setTimeout;
  const pause = (ms: number) => new Promise((resolve) => realTimeout(resolve, ms));
  afterEach(() => vi.useRealTimers());

  it.each(heads)('switches %s off, on and to the host at its next time, with no restart', async (head) => {
    const start = new Date('2026-12-26T23:59:58Z').getTime();
    // The database is waited for in real time
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: start });
    // Nothing is missed, so only the clock starts a chain
    for (const { jobs } of schedule) for (const name of jobs) await record(name, '2026-12-26T23:59:57Z');
    const config = { ...all, timezone: 'UTC', schedule: { [head]: '00:00' } };
    const scheduler = await startScheduler(db, config, fakeJobs(), new Date(), 60_000);
    let sunday = 0;
    /** Whether the feature's chain runs at its time in the next week. */
    const runsNext = async () => {
      ran.length = 0;
      vi.setSystemTime(start + sunday++ * 7 * 86_400_000);
      await vi.advanceTimersByTimeAsync(60_000);
      await pause(200);
      return ran.includes(head);
    };
    const feature = features[head];
    try {
      expect(await runsNext()).toBe(true);
      await saveChoice(db, { feature, enabled: false, provider: 'api' });
      expect(await runsNext()).toBe(false);
      await saveChoice(db, { feature, enabled: true, provider: 'api' });
      expect(await runsNext()).toBe(true);
      await saveChoice(db, { feature, enabled: true, provider: 'host' });
      expect(await runsNext()).toBe(false);
    } finally {
      scheduler.stop();
    }
  });

  it.each(heads)('to switch %s on or over starts no run, not even at a restart', async (head) => {
    const feature = features[head];
    // It ran a while ago, and its last time was missed
    await record(head, '2026-12-06T06:30:01Z');
    await saveChoice(db, { feature, enabled: true, provider: 'api' }, new Date('2026-12-23T09:00:00Z'));
    const scheduler = await startScheduler(db, all, fakeJobs(), NOW);
    await scheduler.caughtUp;
    scheduler.stop();
    expect(ran).not.toContain(head);
    expect(ran).toContain('rebuild');
  });

  it.each(['curator', 'categories'] as const)('of longer ago leaves a missed run of %s to be made up', async (head) => {
    await record(head, '2026-12-06T06:30:01Z');
    await saveChoice(db, { feature: features[head], enabled: true, provider: 'api' }, new Date('2026-12-10T09:00:00Z'));
    const scheduler = await startScheduler(db, { ...all, curator: curatorOff, categories: off.categories }, fakeJobs(), NOW);
    await scheduler.caughtUp;
    scheduler.stop();
    expect(ran).toContain(head);
  });

  it.each(['curator', 'categories'] as const)('is not needed to keep a round of %s that the server had from being paid for', async (head) => {
    await record(head, '2026-12-06T06:30:01Z');
    // `config.json` named the host then and the API now
    await record(`${head}:ask`, '2026-12-23T06:35:00Z');
    const scheduler = await startScheduler(db, all, fakeJobs(), NOW);
    await scheduler.caughtUp;
    scheduler.stop();
    expect(ran).not.toContain(head);
  });

  it('is not needed either for a week whose picks an older script made', async () => {
    await record('curator', '2026-12-06T06:30:01Z');
    const [trace] = await db.insert(curatorTraces).values({ runtime: 'host', promptVersion: 'v', brief: 'b', failureReason: 'made up' }).returning();
    const at = new Date('2026-12-20T06:31:00Z');
    await db.insert(curatorTraceCalls).values({ traceId: trace!.id, round: 1, reply: '', startedAt: at, finishedAt: at, inputTokens: 0, outputTokens: 0 });
    const scheduler = await startScheduler(db, all, fakeJobs(), NOW);
    await scheduler.caughtUp;
    scheduler.stop();
    expect(ran).not.toContain('curator');
  });

  it('is asked for again when a waiting chain gets its turn', async () => {
    let wanted = true;
    const run = chainQueue(fakeJobs(), async (chain) => chain !== CURATOR_CHAIN || wanted);
    const first = run(DAILY_CHAIN!);
    const second = run(CURATOR_CHAIN!);
    wanted = false;
    await Promise.all([first, second]);
    expect(ran).toEqual(DAILY);
  });
});

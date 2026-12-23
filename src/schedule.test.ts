import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from './config.js';
import { jobRuns } from './db/schema/index.js';
import { useTestDb } from './db/test-db.js';
import { jobs as registry } from './jobs/registry.js';
import { chainQueue, lastDue, nextRun, schedule, scheduleWith, startScheduler } from './schedule.js';

const db = useTestDb();

// 10:00 in London: both of today's times have passed, at 05:30 and 06:15 UTC
const NOW = new Date('2026-12-23T10:00:00Z');
const london = { timezone: 'Europe/London', schedule: {} };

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

const DAILY = ['sync', 'enrich', 'expand tmdb_related', 'embed'];
const WEEKLY = 'expand tmdb_discover tmdb_trending people';
const SUNDAY = [WEEKLY, 'embed'];
const [DAILY_CHAIN, RATINGS_CHAIN, REBUILD_CHAIN, WEEKLY_CHAIN, BACKUP_CHAIN] = schedule;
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
  const scheduler = await startScheduler(london, fakeJobs(), now);
  await scheduler.caughtUp;
  scheduler.stop();
}

beforeEach(() => {
  ran.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the table', () => {
  it('holds the 05:30 chain, ratings at 05:45, rebuild at 06:15, and on Sundays expand at 06:00 and backup at 07:00', () => {
    expect(schedule).toEqual([
      { at: '05:30', jobs: DAILY },
      { at: '05:45', jobs: ['ratings'] },
      { at: '06:15', jobs: ['rebuild'] },
      { at: '06:00', weekday: 'SUN', jobs: SUNDAY },
      { at: '07:00', weekday: 'SUN', jobs: ['backup'] },
    ]);
    for (const entry of schedule.flatMap((chain) => chain.jobs)) expect(registry).toHaveProperty(entry.split(' ')[0]!);
  });

  it('takes a chain time from the configuration', () => {
    expect(scheduleWith({ rebuild: '07:00' }).map((chain) => chain.at)).toEqual(['05:30', '05:45', '07:00', '06:00', '07:00']);
    expect(scheduleWith({ expand: '03:00' }).map((chain) => chain.at)).toEqual(['05:30', '05:45', '06:15', '03:00', '07:00']);
    expect(scheduleWith({ backup: '08:00' }).map((chain) => chain.at)).toEqual(['05:30', '05:45', '06:15', '06:00', '08:00']);
  });

  it('rejects a time for a job that starts no chain', () => {
    expect(() => scheduleWith({ enrich: '07:00' })).toThrow('schedule.enrich starts no chain');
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

describe('start-up', () => {
  const succeeded = async (day: string) => {
    for (const name of DAILY) await record(name, `${day}T05:30:01Z`);
    await record('ratings', `${day}T05:45:01Z`);
    await record('rebuild', `${day}T06:15:01Z`);
    // The Sunday before both days
    for (const name of SUNDAY) await record(name, '2026-12-20T06:00:01Z');
    await record('backup', '2026-12-20T07:00:01Z');
  };

  it('runs a chain missed while stopped once', async () => {
    await succeeded('2026-12-22');
    await start();
    expect(ran).toEqual([...DAILY, 'ratings', 'rebuild']);
  });

  it('runs every chain of a new instance', async () => {
    await start();
    expect(ran).toEqual([...DAILY, 'ratings', 'rebuild', ...SUNDAY, 'backup']);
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
    ['the daily expand', 'expand tmdb_related', '2026-12-20T06:00:01Z', [...DAILY, 'ratings', 'rebuild', ...SUNDAY, 'backup']],
    ['the Sunday expand', SUNDAY, '2026-12-23T05:30:01Z', [...DAILY, 'ratings', 'rebuild', 'backup']],
    ['an expand from before it took sources', 'expand', '2026-12-23T05:30:01Z', [...DAILY, 'ratings', 'rebuild', ...SUNDAY, 'backup']],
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
    await record('rebuild', '2026-12-23T06:15:01Z');
    for (const name of SUNDAY) await record(name, '2026-12-20T06:00:01Z');
    await record('backup', '2026-12-20T07:00:01Z');
    await start();
    expect(ran).toEqual([]);
  });
});

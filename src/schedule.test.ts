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
    schedule.flatMap((chain) => chain.jobs).map((name) => [
      name,
      async () => {
        ran.push(name);
        if (name === failing) throw new Error('upstream is down');
      },
    ]),
  );

const record = (jobName: string, startedAt: string, outcome: 'running' | 'succeeded' | 'failed' = 'succeeded') =>
  db.insert(jobRuns).values({ jobName, startedAt: new Date(startedAt), outcome });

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
  it('holds the 05:30 chain and rebuild at 06:15', () => {
    expect(schedule).toEqual([
      { at: '05:30', jobs: ['sync', 'enrich', 'expand'] },
      { at: '06:15', jobs: ['rebuild'] },
    ]);
    for (const name of schedule.flatMap((chain) => chain.jobs)) expect(registry).toHaveProperty(name);
  });

  it('takes a chain time from the configuration', () => {
    expect(scheduleWith({ rebuild: '07:00' }).map((chain) => chain.at)).toEqual(['05:30', '07:00']);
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
    const inLondon = nextRun('05:30', 'Europe/London', NOW);
    const inNewYork = nextRun('05:30', 'America/New_York', NOW);
    expect(inLondon.toISOString()).toBe('2026-12-24T05:30:00.000Z');
    expect(inNewYork.toISOString()).toBe('2026-12-23T10:30:00.000Z');
    expect(nextRun('05:30', 'America/New_York', new Date('2026-12-23T11:00:00Z')).getTime() - inLondon.getTime()).toBe(
      5 * 3_600_000,
    );
  });

  it('keep the local time across a daylight saving change', () => {
    expect(nextRun('05:30', 'Europe/London', new Date('2027-03-27T12:00:00Z')).toISOString()).toBe(
      '2027-03-28T04:30:00.000Z',
    );
  });

  it('give the last due time before now', () => {
    expect(lastDue('06:15', 'Europe/London', NOW).toISOString()).toBe('2026-12-23T06:15:00.000Z');
  });
});

describe('a chain', () => {
  const [daily, rebuild] = schedule;

  it('skips the rest after a failed job, and the next chain still runs', async () => {
    const run = chainQueue(fakeJobs('sync'));
    void run(daily!);
    await run(rebuild!);
    expect(ran).toEqual(['sync', 'rebuild']);
  });

  it('runs one at a time, and is not queued twice', async () => {
    const run = chainQueue(fakeJobs());
    await Promise.all([run(daily!), run(rebuild!), run(daily!), run(rebuild!)]);
    expect(ran).toEqual(['sync', 'enrich', 'expand', 'rebuild']);
  });
});

describe('start-up', () => {
  const succeeded = async (day: string) => {
    for (const name of ['sync', 'enrich', 'expand']) await record(name, `${day}T05:30:01Z`);
    await record('rebuild', `${day}T06:15:01Z`);
  };

  it('runs a chain missed while stopped once', async () => {
    await succeeded('2026-12-22');
    await start();
    expect(ran).toEqual(['sync', 'enrich', 'expand', 'rebuild']);
  });

  it('runs every chain of a new instance', async () => {
    await start();
    expect(ran).toEqual(['sync', 'enrich', 'expand', 'rebuild']);
  });

  it('runs nothing when the last due runs are recorded', async () => {
    await succeeded('2026-12-23');
    await start();
    expect(ran).toEqual([]);
  });

  it('runs only the chain that was missed', async () => {
    await succeeded('2026-12-22');
    // 05:45: the chain is due today, rebuild was last due yesterday
    await start(new Date('2026-12-23T05:45:00Z'));
    expect(ran).toEqual(['sync', 'enrich', 'expand']);
  });

  it.each([
    ['killed during a job', 'running'],
    ['stopped between two jobs', undefined],
  ] as const)('runs a chain again when the process was %s', async (_case, outcome) => {
    await record('sync', '2026-12-23T05:30:01Z');
    if (outcome) await record('enrich', '2026-12-23T05:31:00Z', outcome);
    await record('rebuild', '2026-12-23T06:15:01Z');
    await start();
    expect(ran).toEqual(['sync', 'enrich', 'expand']);
  });

  it('leaves a failed chain until its next time', async () => {
    await record('sync', '2026-12-23T05:30:01Z', 'failed');
    await record('rebuild', '2026-12-23T06:15:01Z');
    await start();
    expect(ran).toEqual([]);
  });
});

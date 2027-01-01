import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from './config.js';
import { saveChoice } from './db/ai-settings.js';
import { jobRuns } from './db/schema/index.js';
import { saveSettings } from './db/settings.js';
import { useTestDb } from './db/test-db.js';
import { giveToHost } from './jobs/host-work.js';
import { heldByMove, nextStart, schedule, startScheduler } from './schedule.js';

const db = useTestDb();

// Sunday 27 December 2026, the curator's day, at 06:30 UTC
const SUNDAY = (time: string) => new Date(`2026-12-27T${time}Z`);
const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB', timezone: 'UTC', curator: { enabled: true } });
const times = { curator: '06:30', categories: '05:55', backup: '07:00' };

// The default second is not enough on a machine that runs other test files beside this one
const patient = { timeout: 10_000 };
const ran: string[] = [];
const fakeJobs = () =>
  Object.fromEntries(
    schedule.map(({ jobs }) => {
      const names = jobs.map((entry) => entry.split(' ')[0]!);
      return names.map((name) => [
        name,
        async () => {
          ran.push(name);
          await record(name, new Date());
        },
      ]);
    }).flat(),
  );
const record = (jobName: string, startedAt: Date) =>
  db.insert(jobRuns).values({ jobName, startedAt, finishedAt: startedAt, outcome: 'succeeded' });

beforeEach(() => {
  ran.length = 0;
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

type Change = Parameters<typeof saveSettings>[1];
const change = (what: Change, at: Date) => saveSettings(db, what, config, times, at);

/** Started anew at that moment: what a restart makes up for. */
async function restart(now: Date) {
  vi.useFakeTimers({ now, shouldAdvanceTime: true, toFake: ['Date'] });
  const scheduler = await startScheduler(db, config, fakeJobs(), now);
  await scheduler.caughtUp;
  scheduler.stop();
  vi.useRealTimers();
}
const curatorRuns = () => ran.filter((job) => job === 'curator').length;

// Each brings the curator's time round again on the same Sunday, after it ran at 06:30 UTC
const AGAIN: [string, Change][] = [
  ['a later time', { times: { curator: '20:00' } }],
  ['a zone further west', { timezone: 'America/Los_Angeles' }],
];

describe('a paid run after a change of the clock', () => {
  beforeEach(() => record('curator', new Date('2026-12-20T06:30:01Z')));

  it.each(AGAIN)('does not come twice with %s, when it is due or after a restart', async (_case, what) => {
    await record('curator', SUNDAY('06:30:01'));
    await change(what, SUNDAY('08:00:00'));
    const due = SUNDAY('20:00:00');
    const zone = 'timezone' in what ? what.timezone! : 'UTC';
    expect(await heldByMove(db, 'curator', what.timezone ? SUNDAY('14:30:00') : due, zone)).toBe(true);
    await restart(SUNDAY('21:00:00'));
    await restart(new Date('2026-12-29T21:00:00Z'));
    expect(curatorRuns()).toBe(0);
    // The week after is a week of its own
    const next = await nextStart(db, 'curator', what.timezone ? {} : { curator: '20:00' }, zone, SUNDAY('09:00:00'));
    expect(next.toISOString().slice(0, 10)).toBe('2027-01-03');
    await restart(new Date('2027-01-04T21:00:00Z'));
    expect(curatorRuns()).toBe(1);
  });

  it('comes once, at its new time, when the time is moved on before it ran', async () => {
    await change({ times: { curator: '08:00' } }, SUNDAY('05:00:00'));
    await restart(SUNDAY('07:00:00'));
    expect(curatorRuns()).toBe(0);
    await restart(SUNDAY('09:00:00'));
    await restart(SUNDAY('10:00:00'));
    expect(curatorRuns()).toBe(1);
  });

  it('is not made up for a time that had passed when the clock was changed', async () => {
    await change({ times: { curator: '04:00' } }, SUNDAY('05:00:00'));
    await restart(SUNDAY('05:30:00'));
    expect(curatorRuns()).toBe(0);
  });

  it('of the categories does not come twice in a day, and comes the next', async () => {
    await record('categories', SUNDAY('05:55:01'));
    await change({ times: { categories: '23:00' } }, SUNDAY('06:00:00'));
    expect(await heldByMove(db, 'categories', SUNDAY('23:00:00'), 'UTC')).toBe(true);
    expect(await heldByMove(db, 'categories', new Date('2026-12-28T23:00:00Z'), 'UTC')).toBe(false);
  });

  it('is left alone by a change of the time of another job', async () => {
    await record('curator', SUNDAY('06:30:01'));
    await change({ times: { backup: '20:00' } }, SUNDAY('08:00:00'));
    expect(await heldByMove(db, 'curator', SUNDAY('20:00:00'), 'UTC')).toBe(false);
  });

  it.each(AGAIN)('is not given to the server’s script a second time with %s', async (_case, what) => {
    await saveChoice(db, { feature: 'curator', enabled: true, provider: 'host' }, new Date('2026-12-01T00:00:00Z'));
    vi.stubEnv('CONFIG_PATH', 'config.example.json');
    vi.useFakeTimers({ now: SUNDAY('07:00:00'), shouldAdvanceTime: true, toFake: ['Date'] });
    const round = async (now: Date) => {
      vi.setSystemTime(now);
      return giveToHost(db, 'curator', async (due) => due, now);
    };
    // The file's zone is London, which is UTC in December
    expect(await round(SUNDAY('07:00:00'))).toBe(true);
    await db.update(jobRuns).set({ startedAt: SUNDAY('07:00:00') }).where(undefined);
    await change(what, SUNDAY('08:00:00'));
    expect(await round(SUNDAY('21:00:00'))).toBe(false);
    expect(await round(new Date('2026-12-30T21:00:00Z'))).toBe(false);
    expect(await round(new Date('2027-01-04T07:00:00Z'))).toBe(true);
  });
});

describe('the longest jump there is', () => {
  // The first zone to see a day and the last, 25 hours apart, with the first and the last minute of the day
  const east = { ...config, timezone: 'Pacific/Kiritimati', schedule: { curator: '00:00', categories: '00:00' } };
  const west = { timezone: 'Pacific/Pago_Pago', times: { curator: '23:59', categories: '23:59' } };
  const startedIn = async (at: Date) => {
    vi.useFakeTimers({ now: at, shouldAdvanceTime: true, toFake: ['Date'] });
    const scheduler = await startScheduler(db, { ...east, categories: { ...east.categories, enabled: true } }, fakeJobs(), at);
    await scheduler.caughtUp;
    scheduler.stop();
    vi.useRealTimers();
  };

  it('west has the week’s run once, and the day’s', async () => {
    // Sunday 27 December begins there on Saturday at 10:00 UTC
    const first = new Date('2026-12-26T10:00:01Z');
    for (const job of ['curator', 'categories']) await record(job, first);
    await saveSettings(db, west, east, {}, new Date('2026-12-26T10:30:00Z'));
    // It is Friday there. Every hour until the Sunday is over in the last zone
    for (let hour = 0; hour < 50; hour += 1) await startedIn(new Date(first.getTime() + (hour + 1) * 3_600_000));
    expect(curatorRuns()).toBe(0);
    // Its Friday night is held, and the nights after it are days of their own
    expect(ran.filter((job) => job === 'categories')).toHaveLength(2);
    expect((await nextStart(db, 'curator', west.times, west.timezone, new Date('2026-12-28T11:00:00Z'))).toISOString()).toBe('2027-01-04T10:59:00.000Z');
  });

  it('back east, after a run in the last minute of the week, has it once too', async () => {
    await saveSettings(db, west, east, {}, new Date('2026-12-20T00:00:00Z'));
    await record('curator', new Date('2026-12-28T10:59:01Z'));
    await saveSettings(db, { timezone: east.timezone, times: { curator: '23:59' } }, east, {}, new Date('2026-12-28T11:30:00Z'));
    for (let hour = 1; hour < 60; hour += 3) await startedIn(new Date(Date.parse('2026-12-28T11:30:00Z') + hour * 3_600_000));
    expect(curatorRuns()).toBe(0);
    expect((await nextStart(db, 'curator', { curator: '23:59' }, east.timezone, new Date('2026-12-29T00:00:00Z'))).toISOString()).toBe('2027-01-03T09:59:00.000Z');
  });
});

describe('a running scheduler', () => {
  it('takes a new time with no restart, and runs no paid job a second time for it', async () => {
    await record('curator', new Date('2026-12-20T06:30:01Z'));
    for (const name of ['sync', 'enrich', 'expand tmdb_related', 'outside', 'embed', 'ratings', 'imdb-genres', 'rebuild', 'expand tmdb_discover tmdb_trending people', 'backup']) {
      await record(name, SUNDAY('06:29:00'));
    }
    vi.useFakeTimers({ now: SUNDAY('06:29:58'), shouldAdvanceTime: true });
    const scheduler = await startScheduler(db, config, fakeJobs(), SUNDAY('06:29:58'), 100);
    await scheduler.caughtUp;
    await vi.advanceTimersByTimeAsync(3_000);
    await vi.waitFor(() => expect(curatorRuns()).toBe(1), patient);
    // The backup is not paid for: it shows that the new times are the ones that fire
    await saveSettings(db, { times: { curator: '06:32', backup: '06:32' } }, config, times, new Date());
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => expect(console.log).toHaveBeenCalledWith(expect.stringContaining('the times were changed')), patient);
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    await vi.waitFor(() => expect(ran).toContain('backup'), patient);
    await vi.advanceTimersByTimeAsync(1_000);
    scheduler.stop();
    expect(curatorRuns()).toBe(1);
  });
});

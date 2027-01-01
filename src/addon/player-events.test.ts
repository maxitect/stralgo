import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authSecret } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { householdWriteDb } from '../db/index.js';
import { claimRequest, hasWaitingRequest, SYNC_FINISHED } from '../db/job-requests.js';
import { jobRequests, playerEventCounts, recommendationItems, recommendationRuns, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { params } from '../engine/params.js';
import { createApp } from './app.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const appIn = (timezone: string) =>
  createApp({
    token,
    config: configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB', timezone }),
    authSecret,
  });
const app = appIn('UTC');

// As stremio-core 0.72.0 writes them: `player_event_path` and the addresses its own tests expect
const film = 'movie/tt9900001';
const episode = 'series/tt9900003%3A1%3A2';
const HOUR = 3_600_000;
const event = (what: string, action: string, currentTime = 0, duration = HOUR) =>
  `/${token}/player/${what}/action=${action}&currentTime=${currentTime}&duration=${duration}.json`;
const atRatio = (ratio: number) => ratio * HOUR;

let log: ReturnType<typeof vi.spyOn>;
let errorLog: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// The default second is not enough for two hundred writes on a machine that runs other test files beside this one
const patient = { timeout: 10_000 };
const settled = () =>
  vi.waitFor(() => {
    const { totalCount, idleCount, waitingCount } = householdWriteDb(db.household).$client;
    expect([waitingCount, totalCount - idleCount]).toEqual([0, 0]);
  }, patient);
/** The reply does not wait for the writes, so a test does. */
async function send(paths: string[], to = app) {
  const responses = await Promise.all(paths.map((path) => to.request(path)));
  await new Promise((resolve) => setTimeout(resolve, 20));
  await settled();
  return responses;
}
const counts = async () =>
  Object.fromEntries((await db.select().from(playerEventCounts)).map(({ action, events }) => [action, events]));
const requests = () => db.select().from(jobRequests);

describe('a player’s event', () => {
  it('is counted by kind, for a film and an episode', async () => {
    const responses = await send([
      event(film, 'start'),
      event(film, 'pause', 600_000),
      event(film, 'stop', 600_000),
      event(episode, 'start', 0, 0),
      event(episode, 'start', 900_000),
      event(episode, 'stop', 900_000),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ success: true });
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('access-control-allow-origin')).toBe('*');
    }
    expect(await counts()).toEqual({ start: 3, pause: 1, stop: 2 });
    expect(errorLog).not.toHaveBeenCalled();
  });

  it.each([
    ['Pacific/Auckland', '2026-06-16'],
    ['UTC', '2026-06-15'],
  ])('is counted under the day in %s', async (timezone, day) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T23:30:00Z') });
    await send([event(film, 'start')], appIn(timezone));
    expect(await db.select().from(playerEventCounts)).toEqual([{ day, action: 'start', events: 1, householdId: 1 }]);
  });

  it('is logged without the token, what was played or how far it got', async () => {
    await send([event(film, 'stop', atRatio(0.95)), event(episode, 'stop', atRatio(0.95))]);
    const lines = log.mock.calls.flat() as string[];
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).toMatch(/^GET \/<token>\/player\/<omitted> 200 \d+ms$/);
  });
});

describe('finishing', () => {
  it('asks for one look at the library, soon after the last of its events', async () => {
    const before = Date.now();
    await send(Array.from({ length: 10 }, () => event(film, 'stop', atRatio(params.film_watched_ratio))));
    const [request, ...others] = await requests();
    expect(others).toEqual([]);
    expect(request).toMatchObject({ jobName: SYNC_FINISHED, argument: 'tt9900001', startedAt: null });
    const wait = params.finished_sync_wait_minutes * 60_000;
    expect(request!.notBefore!.getTime()).toBeGreaterThanOrEqual(before + wait);
    expect(await hasWaitingRequest(new Date(before + wait - 1000))).toBe(false);
    expect(await claimRequest(new Date(Date.now() + wait))).toMatchObject({ id: request!.id });
    expect(await counts()).toEqual({ stop: 10 });
  });

  it('is asked about under the series, not the episode', async () => {
    await send([event(episode, 'stop', atRatio(0.95))]);
    expect((await requests()).map(({ argument }) => argument)).toEqual(['tt9900003']);
  });

  it('asks for no more titles at once than the limit, however many are told of', async () => {
    const stops = Array.from({ length: 200 }, (_, i) => event(`movie/tt${1000 + i}`, 'stop', HOUR));
    // A write gives up after 5 s without the one connection that writes: it is opened before two hundred queue for it
    await householdWriteDb(db.household).$client.query('select 1');
    await send(stops);
    const waiting = await requests();
    expect(waiting).toHaveLength(params.finished_titles_waiting);
    expect(await counts()).toEqual({ stop: 200 });
    // One that waits already is still put off by its next event
    const [first] = waiting;
    await send([event(`movie/${first!.argument}`, 'stop', HOUR)]);
    const moved = (await requests()).find(({ id }) => id === first!.id)!;
    expect(moved.notBefore!.getTime()).toBeGreaterThan(first!.notBefore!.getTime());
    expect(await requests()).toHaveLength(params.finished_titles_waiting);
  });

  it.each([
    ['a stop just before the end', event(film, 'stop', atRatio(params.film_watched_ratio) - 1)],
    ['a stop with no known duration', event(film, 'stop', 600_000, 0)],
    ['a pause at the end', event(film, 'pause', HOUR)],
    ['a seek to the end', event(film, 'start', HOUR)],
  ])('is not %s', async (_, path) => {
    await send([path]);
    expect(await requests()).toEqual([]);
    expect(Object.values(await counts())).toEqual([1]);
  });
});

describe('the route', () => {
  const extra = `action=stop&currentTime=${HOUR}&duration=${HOUR}.json`;

  it.each([
    `/${'c'.repeat(64)}/player/${film}/${extra}`,
    `/player/${film}/${extra}`,
    `/${'%62'.repeat(64)}/player/${film}/${extra}`,
  ])('gives a wrong token what the catalog gives it: %s', async (path) => {
    const [response] = await send([path]);
    const catalog = await app.request(`/${'c'.repeat(64)}/catalog/movie/for-alex-movie.json`);
    const seen = async (reply: Response) => [reply.status, await reply.text(), Object.fromEntries(reply.headers)];
    expect(await seen(response!)).toEqual(await seen(catalog));
    expect(await counts()).toEqual({});
    expect(await requests()).toEqual([]);
    expect(log.mock.calls.flat().join('\n')).not.toMatch(/tt99|bbbb|%62|cccc/);
  });

  it.each([
    `${film}.json`,
    `${film}/.json`,
    `${film}/action=stop.json`,
    `${film}/action=ended&currentTime=1&duration=1.json`,
    `${film}/action=stop&currentTime=-1&duration=1.json`,
    `${film}/action=stop&currentTime=1.5&duration=1.json`,
    `${film}/action=stop&currentTime=&duration=1.json`,
    `${film}/action=stop&currentTime=1e3&duration=1.json`,
    `${film}/action=stop&currentTime=${'9'.repeat(30)}&duration=1.json`,
    `${film}/action=stop&currentTime=1&duration=1`,
    `${film}%3A1%3A2/${extra}`,
    `series/tt9900003/${extra}`,
    `channel/tt9900001/${extra}`,
    `movie/yt_id%3Aabc/${extra}`,
    `movie/tt1%27%20or%201/${extra}`,
    `movie/%E0%A4%A/${extra}`,
  ])('writes nothing for %s', async (path) => {
    const [response] = await send([`/${token}/player/${path}`]);
    expect([response!.status, await response!.text()]).toEqual([404, '']);
    expect(await counts()).toEqual({});
    expect(await requests()).toEqual([]);
  });

  it('takes the type and the id from the path alone', async () => {
    await send([`/${token}/player/${film}/id=tt9900009&type=series&${extra}`]);
    expect((await requests()).map(({ argument }) => argument)).toEqual(['tt9900001']);
  });
});

describe('the rows', () => {
  const catalog = `/${token}/catalog/movie/for-alex-movie.json`;
  beforeEach(async () => {
    await db.insert(titles).values({ imdbId: 'tt9900001', name: 'First Film', type: 'movie' });
    const [run] = await db.insert(recommendationRuns).values({ engine: 'naive', outcome: 'succeeded' }).returning();
    await db
      .insert(recommendationItems)
      .values({ runId: run!.id, rowId: 'for-alex-movie', rank: 1, titleId: 'tt9900001', reason: '-' });
  });
  const served = async () => {
    const response = await app.request(catalog);
    return [response.status, await response.json(), Object.fromEntries(response.headers)];
  };

  it('are the same after events, good and bad', async () => {
    const before = await served();
    await send([event(film, 'stop', HOUR), `/${token}/player/${film}/action=x.json`]);
    expect(await served()).toEqual(before);
  });

  it('are served while the events’ tables are locked, and the event is answered at once', { timeout: 30_000 }, async () => {
    const before = await served();
    await settled();
    const holder = await db.$client.connect();
    try {
      await holder.query('begin');
      await holder.query('lock table player_event_counts, job_requests in access exclusive mode');
      // More than the pool that serves the reads has connections
      for (let sent = 0; sent < 12; sent++) {
        expect((await app.request(event(film, 'stop', HOUR))).status).toBe(200);
      }
      expect(await served()).toEqual(before);
      await vi.waitFor(
        () => expect(errorLog).toHaveBeenCalledWith(expect.stringMatching(/^Player event not recorded: .*timeout/)),
        { timeout: 8_000 },
      );
    } finally {
      await holder.query('rollback');
      holder.release();
    }
    await vi.waitFor(settled, { timeout: 10_000 });
    expect(errorLog.mock.calls.flat().join('\n')).not.toMatch(/tt99/);
  });
});

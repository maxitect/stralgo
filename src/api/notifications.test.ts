import { deflateSync } from 'node:zlib';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, sessionCookie } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import {
  conceptTastes,
  curatorPicks,
  curatorRuns,
  homeRows,
  librarySnapshots,
  picksNotices,
  recommendationItems,
  recommendationRuns,
  seriesEpisodes,
  tasteNotices,
  stremioNotices, titleNotices, titleOpinions,
  titles,
  users,
  viewers,
} from '../db/schema/index.js';
import { announce } from '../db/stremio-likes.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { sync } from '../jobs/sync.js';
import type { libraryItemSchema } from '../sources/stremio.js';
import { notificationsSchema, unreadSchema } from './schema/notifications.js';
import { rateQuestionsSchema } from './schema/rate.js';
import { whoSchema } from './schema/who.js';

const db = useTestDb();
const [alex, sam] = [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }];
const [film, series] = ['tt9900001', 'tt9900002'] as const;
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

type Item = z.infer<typeof libraryItemSchema>;

/** A title as Stremio tells of it, played `days` ago. */
const played = (id: string, days: number, state: Partial<Item['state']> = {}, type = 'movie'): Item => ({
  _id: id,
  name: id === film ? 'First Film' : 'First Series',
  type,
  removed: false,
  temp: false,
  _ctime: ago(days).toISOString(),
  _mtime: ago(days).toISOString(),
  state: {
    lastWatched: ago(days).toISOString(),
    timeWatched: 950,
    timeOffset: 950,
    overallTimeWatched: 950,
    timesWatched: 1,
    flaggedWatched: 1,
    duration: 1000,
    video_id: null,
    watched: null,
    ...state,
  },
});

/** Accounts made `since` days ago, so that what was watched after counts. */
async function household(configured = [alex, sam], accounts: [string, 'admin' | 'user', string?][] = [['boss', 'admin', 'alex'], ['sam', 'user', 'sam']], since = 60, settings: object = {}) {
  const config = configSchema.parse({ viewers: configured, region: 'GB', ...settings });
  await ensureViewers(db, config);
  const ids = new Map((await db.select().from(viewers)).map((one) => [one.slug, one.id]));
  for (const [name, role, viewer] of accounts) await createAccount(name, role, viewer === undefined ? undefined : ids.get(viewer));
  await db.update(users).set({ notificationsFrom: ago(since) });
  const cookies = new Map(await Promise.all(accounts.map(async ([name]) => [name, await sessionCookie(name)] as const)));
  const app = createApp({ token: 'd'.repeat(64), config, authSecret });
  const request = (who: string, path: string, body?: unknown) =>
    app.request(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie: cookies.get(who)!, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const items = async (who: string) => notificationsSchema.parse(await (await request(who, '/api/notifications')).json()).items;
  return {
    ids,
    request,
    items,
    list: async (who: string) => (await items(who)).map(({ id }) => id),
    unread: async (who: string) => unreadSchema.parse(await (await request(who, '/api/notifications/unread')).json()).unread,
    read: (who: string, ids: string[]) => request(who, '/api/notifications/read', { ids }),
    clear: (who: string, ids: string[]) => request(who, '/api/notifications/clear', { ids }),
    /** What the home page asks. */
    asked: async (who: string, slug: string) =>
      whoSchema.parse(await (await request(who, `/api/who/${slug}`)).json()).questions.map(({ id, ask }) => `${ask}:${id}`),
    answer: (who: string, title: string, viewers: string[]) => request(who, '/api/who', { title, viewers }),
    rate: (who: string, slug: string, title: string) =>
      request(who, `/api/rate/${slug}`, { title, opinion: 'loved', at: Date.now(), everyLevel: true }),
  };
}

/** A series of ten episodes, all out long ago. */
const episodes = () =>
  db.insert(seriesEpisodes).values(
    Array.from({ length: 10 }, (_, i) => ({ titleId: series, seasonNumber: 1, episodeNumber: i + 1, airDate: '2020-01-01' })),
  );
const upTo = (episode: number, days: number) =>
  played(series, days, { timeWatched: episode * 500, overallTimeWatched: episode * 500, timeOffset: 0, timesWatched: 0, flaggedWatched: 0, video_id: `${series}:1:${episode}` }, 'series');

/** A week's picks: a curator run, and the rows made after it. */
async function pick(week: number, titleIds: string[]) {
  const at = ago(7 * week);
  const [run] = await db.insert(curatorRuns).values({ startedAt: at, finishedAt: at, status: 'succeeded', raw: '' }).returning();
  await db.insert(curatorPicks).values(
    titleIds.map((titleId, i) => ({ runId: run!.id, position: i + 1, title: titleId, year: 2026, type: 'movie' as const, reason: 'Good', titleId, outcome: 'valid' as const })),
  );
  return { id: run!.id, rows: () => rows(new Date(at.getTime() + DAY), titleIds) };
}
async function rows(createdAt: Date, titleIds: string[]) {
  const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded', createdAt }).returning();
  if (titleIds.length) {
    await db.insert(recommendationItems).values(titleIds.map((titleId, i) => ({ runId: run!.id, rowId: 'picks', rank: i + 1, titleId, reason: 'Good' })));
  }
}

beforeEach(async () => {
  vi.stubEnv('STREMIO_AUTH_KEY', 'dummy-key');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await db.insert(titles).values([
    { imdbId: film, name: 'First Film', type: 'movie' },
    { imdbId: series, name: 'First Series', type: 'series' },
  ]);
});
afterEach(() => vi.unstubAllEnvs());

describe('a newly watched title', () => {
  it('is one item for each person, and a second sync adds none', async () => {
    const home = await household();
    const library = async () => [played(film, 0.1)];
    await sync(db, library);
    for (const who of ['boss', 'sam']) {
      expect(await home.items(who)).toMatchObject([{ id: `who:${film}`, read: false, kind: 'question', question: { name: 'First Film', ask: 'who' } }]);
    }
    await sync(db, library);
    for (const who of ['boss', 'sam']) expect(await home.list(who)).toEqual([`who:${film}`]);
    expect(await db.$count(titleNotices)).toBe(0);
  });

  it('is settled by one answer, and then only those who watched are asked how it was', async () => {
    const home = await household();
    await sync(db, async () => [played(film, 0.1)]);
    await home.answer('boss', film, ['sam']);
    expect(await home.list('boss')).toEqual([]);
    expect(await home.items('sam')).toMatchObject([{ id: `how:${film}`, read: false, question: { ask: 'how' } }]);
    expect(await home.asked('sam', 'sam')).toEqual([`how:${film}`]);
    await home.rate('sam', 'sam', film);
    expect(await home.list('sam')).toEqual([]);
    expect(await home.asked('sam', 'sam')).toEqual([]);
  });

  it('from before the account’s centre is not there, though the home page asks about it', async () => {
    const home = await household(undefined, undefined, 3);
    await sync(db, async () => [played(film, 4)]);
    expect(await home.list('sam')).toEqual([]);
    expect(await home.asked('sam', 'sam')).toEqual([`who:${film}`]);
  });

  it('is not one half watched', async () => {
    const home = await household();
    await sync(db, async () => [played(film, 0.1, { timeOffset: 500, timesWatched: 0, flaggedWatched: 0 })]);
    expect(await home.list('sam')).toEqual([]);
    expect(await home.asked('sam', 'sam')).toEqual([]);
  });

  it('with one viewer asks how it was, and never who', async () => {
    const home = await household([alex], [['boss', 'admin', 'alex']]);
    await sync(db, async () => [played(film, 0.1), upTo(2, 0.1)]);
    await episodes();
    expect(await home.list('boss')).toEqual([`how:${film}`]);
  });

  it('is asked about of an admin who is no viewer, as anyone may say who watched', async () => {
    const home = await household(undefined, [['boss', 'admin'], ['sam', 'user', 'sam']]);
    await sync(db, async () => [played(film, 0.1)]);
    expect(await home.list('boss')).toEqual([`who:${film}`]);
    await home.answer('boss', film, ['alex', 'sam']);
    expect(await home.list('boss')).toEqual([]);
  });

  it('of a viewer who has left is still nobody’s rating to give', async () => {
    const home = await household();
    await ensureViewers(db, { viewers: [alex] });
    await sync(db, async () => [played(film, 0.1)]);
    expect(await home.list('sam')).toEqual([]);
    expect(await home.list('boss')).toEqual([`how:${film}`]);
  });
});

describe('a series', () => {
  it('is asked about once as it is started, not while it is followed, and rated once at the end, here and on Home', async () => {
    const home = await household();
    await episodes();
    await sync(db, async () => [upTo(1, 0.3)]);
    expect(await home.list('sam')).toEqual([`who:${series}`]);
    await home.answer('boss', series, ['alex', 'sam']);
    for (const episode of [1, 2, 5]) {
      await sync(db, async () => [upTo(episode, 0.2 - episode / 100)]);
      expect(await home.list('sam')).toEqual([]);
      expect(await home.asked('sam', 'sam')).toEqual([]);
    }
    await sync(db, async () => [upTo(10, 0.1)]);
    expect(await home.list('sam')).toEqual([`how:${series}`]);
    expect(await home.asked('sam', 'sam')).toEqual([`how:${series}`]);
    await home.rate('sam', 'sam', series);
    expect(await home.list('sam')).toEqual([]);
    expect(await home.list('boss')).toEqual([`how:${series}`]);
  });

  it('is rated too when it seems dropped', async () => {
    const home = await household();
    await episodes();
    await sync(db, async () => [upTo(2, 30)]);
    await home.answer('boss', series, ['sam']);
    expect(await home.list('sam')).toEqual([`how:${series}`]);
    // 30 days since the last play, but 9 since it was given up
    expect(await home.asked('sam', 'sam')).toEqual([`how:${series}`]);
  });
});

describe('This Week’s Picks', () => {
  it('are one item for everyone once they are in the rows, and the next week’s another', async () => {
    const home = await household(undefined, [['boss', 'admin'], ['sam', 'user', 'sam']]);
    const old = await pick(2, [film]);
    expect(await home.list('sam')).toEqual([]);
    await old.rows();
    for (const who of ['boss', 'sam']) {
      expect(await home.items(who)).toEqual([{ id: `picks:${old.id}`, read: false, kind: 'picks', row: "This Week's Picks", titles: [{ id: film, name: 'First Film' }] }]);
    }
    await home.clear('sam', [`picks:${old.id}`]);
    await rows(ago(8), [film]);
    expect(await home.list('sam')).toEqual([]);
    const next = await pick(1, [series]);
    expect(await home.list('sam')).toEqual([]);
    await next.rows();
    expect(await home.list('sam')).toEqual([`picks:${next.id}`]);
    // The admin has turned the row off
    await db.insert(homeRows).values({ rowId: 'picks', shown: false });
    expect(await home.list('sam')).toEqual([]);
    await db.delete(homeRows);
    // A household that has turned the curator off
    await rows(ago(1), []);
    expect(await home.list('sam')).toEqual([]);
  });

  it('from before the account’s centre are not there', async () => {
    const home = await household(undefined, undefined, 3);
    await (await pick(1, [film])).rows();
    expect(await home.list('sam')).toEqual([]);
  });
});

describe('what a person read or cleared', () => {
  it('is theirs alone, and an unknown item is nobody’s', async () => {
    const home = await household();
    await sync(db, async () => [played(film, 0.1)]);
    const who = `who:${film}`;
    expect([await home.unread('boss'), await home.unread('sam')]).toEqual([1, 1]);
    expect((await home.read('boss', [who, 'who:tt9999999', 'picks:7', 'how:nonsense'])).status).toBe(204);
    expect([await home.unread('boss'), await home.unread('sam')]).toEqual([0, 1]);
    expect((await home.items('boss'))[0]!.read).toBe(true);
    expect((await home.clear('boss', [who])).status).toBe(204);
    expect(await home.list('boss')).toEqual([]);
    expect(await home.list('sam')).toEqual([who]);
    expect(await db.$count(titleNotices)).toBe(1);
    // Clearing answers nothing
    expect(await home.asked('boss', 'alex')).toEqual([who]);
    // The names of the other's viewer or account change nothing: the session alone says whose list it is
    for (const field of ['viewer', 'userId']) {
      await home.request('boss', '/api/notifications/clear', { ids: [who], [field]: 'sam' });
      const reply = await home.request('boss', `/api/notifications?${field}=sam`);
      expect(notificationsSchema.parse(await reply.json()).items).toEqual([]);
    }
    expect(await home.list('sam')).toEqual([who]);
    expect(await home.unread('sam')).toBe(1);
  });

  it.each([[{}], [{ ids: [] }], [{ ids: 'who:tt1' }], [null]])('refuses %j', async (body) => {
    const home = await household();
    expect((await home.request('sam', '/api/notifications/read', body)).status).toBe(400);
    expect((await home.request('sam', '/api/notifications/clear', body)).status).toBe(400);
  });

  it('keeps the changes of categories apart by day, and goes with the account', async () => {
    const home = await household();
    await db.insert(conceptTastes).values({ viewerId: home.ids.get('sam')!, concept: 'survival', answer: 'never' });
    const [item] = await home.items('sam');
    expect(item).toMatchObject({ id: 'tastes:2026-12-26', kind: 'tastes', changes: [expect.stringContaining('Please answer')] });
    expect(await home.list('boss')).toEqual([]);
    await home.read('sam', [item!.id]);
    expect(await home.unread('sam')).toBe(0);
    await home.clear('sam', [item!.id]);
    expect(await home.list('sam')).toEqual([]);
    // The answer still waits, which the home page says
    expect(((await (await home.request('sam', '/api/summary/sam')).json()) as { tastesToAnswer: number }).tastesToAnswer).toBe(2);
    await db.delete(users).where(eq(users.username, 'sam'));
    expect(await db.$count(tasteNotices)).toBe(0);
  });

  it('is stored once an item, about a title or a run that exists, and never as cleared before it was read', async () => {
    const home = await household();
    const [user] = await db.select().from(users).where(eq(users.username, 'sam'));
    const run = await pick(1, [film]);
    const refused = (query: Promise<unknown>, code: string) => expect(query).rejects.toMatchObject({ cause: { code } });
    const base = { userId: user!.id, readAt: ago(1), clearedAt: ago(0) };
    const early = { clearedAt: ago(2) };
    await db.insert(titleNotices).values([{ ...base, titleId: film, question: 'who' }, { ...base, titleId: film, question: 'how' }]);
    await db.insert(picksNotices).values({ ...base, runId: run.id });
    await db.insert(tasteNotices).values({ ...base, changedOn: '2026-12-26' });
    await refused(db.insert(titleNotices).values({ ...base, titleId: film, question: 'who' }), '23505');
    await refused(db.insert(picksNotices).values({ ...base, runId: run.id }), '23505');
    await refused(db.insert(tasteNotices).values({ ...base, changedOn: '2026-12-26' }), '23505');
    await refused(db.insert(titleNotices).values({ ...base, titleId: 'tt1', question: 'who' }), '23503');
    await refused(db.insert(picksNotices).values({ ...base, runId: 999 }), '23503');
    await refused(db.insert(titleNotices).values({ ...base, ...early, titleId: series, question: 'who' }), '23514');
    await refused(db.update(picksNotices).set(early), '23514');
    await refused(db.insert(tasteNotices).values({ ...base, ...early, changedOn: '2026-12-27' }), '23514');
    expect(home.ids.size).toBe(2);
  });
});

it('a new account does not start with the past', async () => {
  const home = await household();
  await db.insert(librarySnapshots).values({
    titleId: film, name: 'First Film', stremioType: 'movie', removed: false, temp: false, mtime: ago(1), lastWatched: ago(1),
    timeWatched: 950, timeOffset: 950, duration: 1000, overallTimeWatched: 950, timesWatched: 1, flaggedWatched: 1,
  });
  expect(await home.list('sam')).toEqual([`who:${film}`]);
  await db.delete(users).where(eq(users.username, 'sam'));
  await createAccount('sam', 'user', home.ids.get('sam'));
  const cookie = await sessionCookie('sam');
  const app = createApp({ token: 'd'.repeat(64), config: configSchema.parse({ viewers: [alex, sam], region: 'GB' }), authSecret });
  const { items } = notificationsSchema.parse(await (await app.request('/api/notifications', { headers: { cookie } })).json());
  expect(items).toEqual([]);
});

describe('a title marked as watched by hand', () => {
  const byHand = { timeWatched: 0, timeOffset: 0, overallTimeWatched: 0, flaggedWatched: 0, timesWatched: 1 };
  const unmarked = { ...byHand, timesWatched: 0 };
  const film1 = (state: Partial<Item['state']> = byHand) => played(film, 0.1, state);
  const wholeSeries = () => played(series, 0.1, byHand, 'series');
  const marks = () => sync(db, async () => [film1(), wholeSeries()]);

  it('is one item each, film or series: who, then how for each person named, and a second sync adds none', async () => {
    const home = await household();
    await episodes();
    await marks();
    for (const who of ['boss', 'sam']) expect((await home.list(who)).sort()).toEqual([`who:${film}`, `who:${series}`]);
    expect(await home.items('sam')).toContainEqual(
      expect.objectContaining({ id: `who:${film}`, question: expect.objectContaining({ marked: true, played: null, over: true }) }),
    );
    await marks();
    expect(await home.list('sam')).toHaveLength(2);
    await home.answer('boss', film, ['alex', 'sam']);
    await home.answer('boss', series, ['sam']);
    expect(await home.list('boss')).toEqual([`how:${film}`]);
    expect((await home.list('sam')).sort()).toEqual([`how:${film}`, `how:${series}`]);
    expect((await home.asked('sam', 'sam')).sort()).toEqual([`how:${film}`, `how:${series}`]);
  });

  it('asks how it was at once with one viewer', async () => {
    const home = await household([alex], [['boss', 'admin', 'alex']]);
    await episodes();
    await marks();
    expect((await home.list('boss')).sort()).toEqual([`how:${film}`, `how:${series}`]);
  });

  it('is asked about though the series was part watched before the mark', async () => {
    const home = await household();
    await episodes();
    await sync(db, async () => [upTo(2, 0.3)]);
    await home.answer('boss', series, ['sam']);
    expect(await home.list('sam')).toEqual([]);
    await sync(db, async () => [played(series, 0.1, { timeWatched: 1000, overallTimeWatched: 1000, timeOffset: 0, flaggedWatched: 0, video_id: `${series}:1:2`, watched: `${series}:1:2:2:${deflateSync(Buffer.from([3])).toString('base64')}` }, 'series')]);
    expect(await home.list('sam')).toEqual([`how:${series}`]);
    expect(await home.asked('sam', 'sam')).toEqual([`how:${series}`]);
  });

  it('is not in the bell from before the account’s centre, and Home stops asking how it was in time', async () => {
    const home = await household();
    await sync(db, async () => [film1()]);
    await home.answer('boss', film, ['sam']);
    await db.update(users).set({ notificationsFrom: new Date(Date.now() + DAY) });
    expect(await home.list('sam')).toEqual([]);
    expect(await home.asked('sam', 'sam')).toEqual([`how:${film}`]);
    // Counted from the mark, whenever Stremio says it was last watched
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 29 * DAY });
    const cookie = await sessionCookie('sam');
    const app = createApp({ token: 'd'.repeat(64), config: configSchema.parse({ viewers: [alex, sam], region: 'GB' }), authSecret });
    const reply = await app.request('/api/who/sam', { headers: { cookie } });
    expect(whoSchema.parse(await reply.json()).questions).toEqual([]);
    vi.useRealTimers();
  });

  it('asks nothing of whoever has rated or skipped it, however often it is marked', async () => {
    const home = await household();
    await sync(db, async () => [film1(unmarked), played(series, 0.1, unmarked, 'series')]);
    await home.rate('sam', 'sam', film);
    await home.request('sam', '/api/rate/sam', { title: series, opinion: 'skip', at: Date.now() });
    await marks();
    expect(await home.list('sam')).toEqual([]);
    expect(await home.asked('sam', 'sam')).toEqual([]);
    expect((await home.list('boss')).sort()).toEqual([`who:${film}`, `who:${series}`]);
    await home.answer('boss', film, ['alex', 'sam']);
    await sync(db, async () => [film1({ ...byHand, timesWatched: 2 }), wholeSeries()]);
    expect(await home.list('sam')).toEqual([]);
    expect(await home.asked('sam', 'sam')).toEqual([]);
  });

  it('is no news when it was made before the account’s centre, though the first sync only shows it now', async () => {
    const home = await household([alex], [['boss', 'admin', 'alex']], 10);
    await sync(db, async () => [played(film, 400, byHand), played(series, 5, byHand, 'series')]);
    expect(await home.list('boss')).toEqual([`how:${series}`]);
    expect(await home.asked('boss', 'alex')).toEqual([`how:${series}`]);
    // It still leads Rate, which has no such limit
    const { questions } = rateQuestionsSchema.parse(await (await home.request('boss', '/api/rate/alex/questions?list=library')).json());
    expect(questions.map(({ id }) => id).sort()).toEqual([film, series]);
  });

  it('gives no day of a play, though it was played, unmarked and marked again', async () => {
    const home = await household();
    const counters = { timeOffset: 0, timeWatched: 950, overallTimeWatched: 950, flaggedWatched: 1 };
    await sync(db, async () => [played(film, 20)]);
    await sync(db, async () => [played(film, 10, { ...counters, timesWatched: 0 })]);
    await sync(db, async () => [played(film, 0.1, { ...counters, timesWatched: 1 })]);
    expect(await home.items('sam')).toMatchObject([{ id: `who:${film}`, question: { marked: true, played: null } }]);
  });

  it('leaves the bell and the home page once unmarked', async () => {
    const home = await household();
    await sync(db, async () => [film1()]);
    expect(await home.list('sam')).toEqual([`who:${film}`]);
    await sync(db, async () => [film1(unmarked)]);
    expect(await home.list('sam')).toEqual([]);
    expect(await home.asked('sam', 'sam')).toEqual([]);
  });
});

describe('that ratings go to Stremio (SPEC §4.4)', () => {
  it('is told to the admin alone, once, with how many titles', async () => {
    const home = await household();
    await db.insert(titleOpinions).values([
      { titleId: film, viewerId: home.ids.get('alex')!, opinion: 'loved' },
      { titleId: series, viewerId: home.ids.get('alex')!, opinion: 'liked' },
    ]);
    await announce(db, new Date());
    await announce(db, new Date());

    expect((await home.items('boss')).filter(({ kind }) => kind === 'stremio')).toEqual([
      { id: 'stremio', read: false, kind: 'stremio', films: 1, marksOn: true, likes: 2, likesOn: false, startsAt: expect.any(String), newAtOnce: false },
    ]);
    expect(await home.list('sam')).not.toContain('stremio');
    // Nothing is taken from a member's list, and nothing written for them
    await home.clear('sam', ['stremio']);
    expect(await db.$count(stremioNotices)).toBe(0);

    await home.read('boss', ['stremio']);
    expect((await home.items('boss')).find(({ id }) => id === 'stremio')).toMatchObject({ read: true });
    expect((await home.clear('boss', ['stremio'])).status).toBe(204);
    expect(await home.list('boss')).not.toContain('stremio');
  });

  it.each([
    ['nothing', undefined, { marksOn: true, newAtOnce: false, startsAt: expect.any(String) }],
    ['true', true, { marksOn: true, newAtOnce: true, startsAt: expect.any(String) }],
    ['false', false, { marksOn: false, newAtOnce: false, startsAt: null }],
  ])('says what waits where the configuration says %s of the marks, with likes off and on', async (_said, marks, expected) => {
    for (const likes of [false, true]) {
      const home = await household(undefined, undefined, undefined, { stremioMarks: { enabled: marks }, stremioLikes: { enabled: likes } });
      await announce(db, new Date());
      expect((await home.items('boss')).find(({ id }) => id === 'stremio')).toMatchObject({ ...expected, likesOn: likes });
      await db.delete(users);
    }
  });
});

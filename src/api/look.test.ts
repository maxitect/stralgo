import { eq } from 'drizzle-orm';
import { sendNotification } from 'web-push';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, sessionCookie } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { libraryCounts } from '../db/library-counts.js';
import { writeOpinion } from '../db/opinions.js';
import {
  librarySnapshots,
  pushSubscriptions,
  seriesEpisodes,
  sessions,
  titleNotices,
  titleOpinions,
  titles,
  users,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { push } from '../jobs/push.js';
import { labelEntries } from './label-entries.js';
import { notificationsSchema } from './schema/notifications.js';
import { rateQuestionsSchema } from './schema/rate.js';
import { whoSchema } from './schema/who.js';

const db = useTestDb();
vi.mock(import('web-push'), async (original) => ({ ...(await original()), sendNotification: vi.fn() }));

const [alex, sam] = [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }];
const [film, series] = ['tt9900001', 'tt9900002'] as const;
const MINUTE = 60_000;
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

type Snapshot = typeof librarySnapshots.$inferInsert;

/** The title as the library showed it `days` ago, played `minutes` of two hours and stopped there. */
async function seen(titleId: string, minutes: number, days = 0, over: Partial<Snapshot> = {}) {
  const at = ago(days);
  await db.insert(librarySnapshots).values({
    titleId,
    name: titleId,
    stremioType: titleId === series ? 'series' : 'movie',
    videoId: titleId === series ? `${series}:1:1` : null,
    removed: true,
    temp: true,
    ctime: at,
    mtime: at,
    lastWatched: at,
    capturedAt: at,
    timeWatched: minutes * MINUTE,
    timeOffset: minutes * MINUTE,
    overallTimeWatched: minutes * MINUTE,
    duration: 120 * MINUTE,
    timesWatched: 0,
    flaggedWatched: 0,
    ...over,
  });
}
const finished = (titleId: string, days = 0) =>
  seen(titleId, 118, days, { timeOffset: 0, timesWatched: 1, flaggedWatched: 1 });

async function household(configured = [alex, sam]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB', timezone: 'UTC' });
  await ensureViewers(db, config);
  const ids = new Map((await db.select().from(viewers)).map((one) => [one.slug, one.id]));
  const cookies = new Map<string, string>();
  for (const { slug } of configured) {
    await createAccount(slug, slug === 'alex' ? 'admin' : 'user', ids.get(slug));
    cookies.set(slug, await sessionCookie(slug));
  }
  await db.update(users).set({ notificationsFrom: ago(90) });
  const app = createApp({ token: 'd'.repeat(64), config, authSecret });
  const request = (who: string, path: string, body?: unknown) =>
    app.request(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie: cookies.get(who)!, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const questions = async (who = 'alex') =>
    whoSchema.parse(await (await request(who, `/api/who/${who}`)).json()).questions;
  return {
    ids,
    request,
    questions,
    home: async (who = 'alex') => (await questions(who)).map(({ id, ask }) => `${ask}:${id}`),
    bell: async (who = 'alex') =>
      notificationsSchema.parse(await (await request(who, '/api/notifications')).json()).items.map(({ id }) => id),
    rateList: async (who = 'alex') =>
      rateQuestionsSchema
        .parse(await (await request(who, `/api/rate/${who}/questions?list=library`)).json())
        .questions.map(({ id }) => id),
    answer: (title: string, who: string[]) => request('alex', '/api/who', { title, viewers: who }),
    skip: (title: string) =>
      request('alex', '/api/rate/alex', { title, opinion: 'skip', at: Date.now(), everyLevel: true }),
  };
}

async function pushed() {
  const found = await db
    .select({ sessionId: sessions.id, userId: users.id })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(users.username, 'alex'));
  await db
    .insert(pushSubscriptions)
    .values({ sessionId: found[0]!.sessionId, endpoint: 'https://fcm.googleapis.com/fcm/send/alex', p256dh: 'p', auth: 'a' })
    .onConflictDoNothing();
  await push(db, 'UTC', { publicKey: 'public', privateKey: 'private' }, undefined);
  return vi.mocked(sendNotification).mock.calls.length;
}

beforeEach(async () => {
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  vi.mocked(sendNotification).mockReset().mockResolvedValue({ statusCode: 201, body: '', headers: {} });
  await db.insert(titles).values([
    { imdbId: film, name: 'First Film', type: 'movie' },
    { imdbId: series, name: 'First Series', type: 'series' },
  ]);
  await db.insert(seriesEpisodes).values(
    Array.from({ length: 10 }, (_, i) => ({ titleId: series, seasonNumber: 1, episodeNumber: i + 1, airDate: '2020-01-01' })),
  );
});

describe('a look (SPEC §5.1, §5.4)', () => {
  it.each([
    [[alex], 0],
    [[alex], 30],
    [[alex, sam], 0],
    [[alex, sam], 30],
  ])('asks nothing anywhere, in the household of %j after %i days', async (configured, days) => {
    const page = await household(configured);
    await seen(film, 1, days);
    await seen(series, 1, days);
    expect(await page.home()).toEqual([]);
    expect(await page.bell()).toEqual([]);
    expect(await page.rateList()).toEqual([]);
    expect((await labelEntries(db, new Date())).unlabelled).toEqual([]);
    expect((await libraryCounts(db)).queued).toBe(0);
    expect(await pushed()).toBe(0);
  });

  it('asks nothing about a film under way, and about a finished one at once', async () => {
    const page = await household();
    await seen(film, 60, 1);
    expect(await page.home()).toEqual([]);
    expect(await page.bell()).toEqual([]);
    expect(await pushed()).toBe(0);
    await seen(film, 96);
    expect(await page.home()).toEqual([`who:${film}`]);
    expect(await page.bell()).toEqual([`who:${film}`]);
    await page.answer(film, ['alex']);
    expect(await page.questions()).toMatchObject([{ id: film, ask: 'how', left: false }]);
    expect(await pushed()).toBe(1);
  });

  it('asks about a film left part way after it was left, and says so', async () => {
    const page = await household();
    await seen(film, 60, 15);
    expect(await page.questions()).toMatchObject([{ id: film, ask: 'who', left: true }]);
    await page.answer(film, ['alex']);
    expect(await page.questions()).toMatchObject([{ id: film, ask: 'how', left: true }]);
    expect(await page.bell()).toEqual([`how:${film}`]);
    // "I didn't finish it" is stored as a skip
    await page.skip(film);
    expect(await page.home()).toEqual([]);
    expect(await page.bell()).toEqual([]);
  });

  it('asks how a film left long ago was for as long after it was left as after a finish', async () => {
    const page = await household([alex]);
    await seen(film, 60, 40);
    expect(await page.home()).toEqual([`how:${film}`]);
  });

  it.each([
    ['one viewer', [alex]],
    ['two viewers', [alex, sam]],
  ])('does not end the question with a skip given then, with %s', async (_, configured) => {
    const page = await household(configured);
    await seen(film, 1, 2);
    await page.skip(film);
    await finished(film);
    if (configured.length > 1) await page.answer(film, ['alex']);
    expect(await page.home()).toEqual([`how:${film}`]);
    expect(await page.bell()).toEqual([`how:${film}`]);
    expect(await page.rateList()).toEqual([film]);
    // Skipped once more, now that it was watched
    await page.skip(film);
    expect(await page.home()).toEqual([]);
    expect(await page.bell()).toEqual([]);
    expect(await page.rateList()).toEqual([]);
  });

  it('goes by when a skip was given, where it keeps the age of an answer it replaced', async () => {
    const page = await household([alex]);
    await seen(film, 1, 3);
    const key = { titleId: film, viewerId: page.ids.get('alex')! };
    const then = ago(2);
    // From a page that did not offer every answer, so it is asked about again
    await writeOpinion(db, { ...key, opinion: 'liked', updatedAt: then, confirmedAt: null });
    await finished(film, 1);
    await page.skip(film);
    expect(await db.select().from(titleOpinions)).toMatchObject([{ opinion: 'skip', updatedAt: then }]);
    expect(await page.home()).toEqual([]);
    expect(await page.bell()).toEqual([]);
  });

  it('asks about a film skipped after a look and then marked by hand', async () => {
    const page = await household([alex]);
    await seen(film, 1, 2);
    await page.skip(film);
    await seen(film, 1, 0, { timeOffset: 0, timesWatched: 1 });
    expect(await page.home()).toEqual([`how:${film}`]);
    expect(await page.bell()).toEqual([`how:${film}`]);
    await page.skip(film);
    expect(await page.home()).toEqual([]);
  });

  it('asks nothing new when a film finished and skipped is looked at again', async () => {
    const page = await household([alex]);
    await finished(film, 20);
    expect(await page.home()).toEqual([`how:${film}`]);
    await writeOpinion(db, { titleId: film, viewerId: page.ids.get('alex')!, opinion: 'skip', updatedAt: ago(19) });
    await seen(film, 119, 0, { timeOffset: MINUTE, timesWatched: 1 });
    expect(await page.home()).toEqual([]);
    expect(await page.bell()).toEqual([]);
  });

  it('asks who watched a series once an episode was watched, and not for a minute of one', async () => {
    const page = await household();
    await seen(series, 1, 1);
    expect(await page.home()).toEqual([]);
    await seen(series, 1, 0, { videoId: `${series}:1:5`, overallTimeWatched: 481 * MINUTE, timesWatched: 4 });
    expect(await page.home()).toEqual([`who:${series}`]);
    expect(await page.bell()).toEqual([`who:${series}`]);
  });

  it('does not ask again about a film skipped after it was finished', async () => {
    const page = await household([alex]);
    await seen(film, 1, 3);
    await finished(film, 2);
    await page.skip(film);
    await finished(film);
    expect(await page.home()).toEqual([]);
    expect(await page.bell()).toEqual([]);
  });

  it('does not end the question with a clearing made then, and one made later does', async () => {
    const page = await household([alex]);
    await seen(film, 1, 3);
    const [user] = await db.select({ id: users.id }).from(users);
    // Left in the bell after 14 days, as before looks were told apart, and cleared there
    await db.insert(titleNotices).values({ userId: user!.id, titleId: film, question: 'how', readAt: ago(2), clearedAt: ago(2) });
    await finished(film);
    expect(await page.bell()).toEqual([`how:${film}`]);
    await page.request('alex', '/api/notifications/clear', { ids: [`how:${film}`] });
    expect(await page.bell()).toEqual([]);
  });
});

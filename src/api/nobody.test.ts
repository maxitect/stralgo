import { eq } from 'drizzle-orm';
import { sendNotification } from 'web-push';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, sessionCookie } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { readAudiences } from '../db/audiences.js';
import { libraryCounts } from '../db/library-counts.js';
import { writeOpinion } from '../db/opinions.js';
import { setPushWhen } from '../db/push.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import {
  librarySnapshots,
  pushSubscriptions,
  sessions,
  titleNotices,
  titleOpinions,
  titles,
  users,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { buildProfile } from '../engine/profile.js';
import { push } from '../jobs/push.js';
import { labelEntries } from './label-entries.js';
import { labelPageSchema } from './schema/label.js';
import { notificationsSchema } from './schema/notifications.js';
import { rateQuestionsSchema, rateTitleSchema } from './schema/rate.js';
import { notWatchedReplySchema, whoSavedSchema, whoSchema } from './schema/who.js';

const db = useTestDb();
vi.mock(import('web-push'), async (original) => ({ ...(await original()), sendNotification: vi.fn() }));

const [alex, sam, kim] = [
  { slug: 'alex', name: 'Alex' },
  { slug: 'sam', name: 'Sam' },
  { slug: 'kim', name: 'Kim' },
];
const film = 'tt9900001';
const MINUTE = 60_000;
const DAY = 86_400_000;

/** The film as the library shows it `days` from now, played `minutes` of two hours in all. */
async function seen(minutes: number, days: number, over: Partial<typeof librarySnapshots.$inferInsert> = {}) {
  const at = new Date(Date.now() + days * DAY);
  await db.insert(librarySnapshots).values({
    titleId: film,
    name: film,
    stremioType: 'movie',
    removed: false,
    temp: false,
    ctime: at,
    mtime: at,
    lastWatched: at,
    capturedAt: at,
    timeWatched: minutes * MINUTE,
    timeOffset: 0,
    overallTimeWatched: minutes * MINUTE,
    duration: 120 * MINUTE,
    timesWatched: 0,
    flaggedWatched: 0,
    ...over,
  });
}
const finished = (days: number, times = 1) => seen(118 * times, days, { timesWatched: times, flaggedWatched: 1 });

async function household(configured = [alex, sam]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB', timezone: 'UTC' });
  await ensureViewers(db, config);
  const ids = new Map((await db.select().from(viewers)).map((one) => [one.slug, one.id]));
  const cookies = new Map<string, string>();
  for (const { slug } of configured) {
    await createAccount(slug, slug === 'alex' ? 'admin' : 'user', ids.get(slug));
    cookies.set(slug, await sessionCookie(slug));
  }
  await db.update(users).set({ notificationsFrom: new Date(Date.now() - 90 * DAY) });
  const app = createApp({ token: 'd'.repeat(64), config, authSecret });
  const request = async (path: string, body?: unknown, who = 'alex') => {
    const response = await app.request(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie: cookies.get(who)!, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return response;
  };
  const json = async (path: string, body?: unknown, who?: string) => (await request(path, body, who)).json();
  return {
    ids,
    request,
    home: async (who = 'alex') =>
      whoSchema.parse(await json(`/api/who/${who}`, undefined, who)).questions.map(({ id, ask }) => `${ask}:${id}`),
    bell: async () => notificationsSchema.parse(await json('/api/notifications')).items,
    rateList: async (who = 'alex') =>
      rateQuestionsSchema
        .parse(await json(`/api/rate/${who}/questions?list=library`, undefined, who))
        .questions.map(({ id }) => id),
    card: async (who = 'alex') => rateTitleSchema.parse(await json(`/api/rate/${who}/title/${film}`, undefined, who)).card,
    label: async () => labelPageSchema.parse(await json('/api/label')),
    answer: async (who: string[] | 'nobody') => whoSavedSchema.parse(await json('/api/who', { title: film, viewers: who })),
    notWatched: async (who?: string[] | 'nobody') =>
      notWatchedReplySchema.parse(await json('/api/rate/alex/not-watched', { title: film, viewers: who })),
  };
}

const audience = async () => (await readAudiences(db, [film])).get(film);
const nobody = { viewerIds: [], source: 'manual' };
const rate = (viewerId: number) => writeOpinion(db, { titleId: film, viewerId, opinion: 'liked', updatedAt: new Date() });

async function pushed() {
  const [found] = await db
    .select({ sessionId: sessions.id, userId: users.id })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(users.username, 'alex'));
  await db
    .insert(pushSubscriptions)
    .values({ sessionId: found!.sessionId, endpoint: 'https://fcm.googleapis.com/fcm/send/alex', p256dh: 'p', auth: 'a' })
    .onConflictDoNothing();
  // Right after a viewing, which the morning's one a day does not hold back
  await setPushWhen(db, found!.userId, 'right_after');
  await push(db, 'UTC', { publicKey: 'public', privateKey: 'private' }, [film]);
  return vi.mocked(sendNotification).mock.calls.length;
}

beforeEach(async () => {
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  vi.mocked(sendNotification).mockReset().mockResolvedValue({ statusCode: 201, body: '', headers: {} });
  await db.insert(titles).values({ imdbId: film, name: 'First Film', type: 'movie' });
});

describe.each([
  ['two viewers', [alex, sam]],
  ['three viewers', [alex, sam, kim]],
])('nobody watched it (SPEC §5.4), with %s', (_, configured) => {
  it('is asked about nowhere after the answer, nor after a later look, until it is watched', async () => {
    const page = await household(configured);
    await finished(-20);
    expect(await page.home()).toEqual([`who:${film}`]);
    expect(await pushed()).toBe(1);

    expect(await page.answer('nobody')).toEqual({ saved: true, viewers: [], stays: [] });
    const quiet = async () => {
      expect(await page.home()).toEqual([]);
      expect(await page.bell()).toEqual([]);
      expect(await page.rateList()).toEqual([]);
      expect(await audience()).toEqual(nobody);
      expect((await libraryCounts(db)).queued).toBe(0);
    };
    await quiet();
    // Two minutes of it later on are a look
    await seen(120, 1, { timesWatched: 1 });
    await quiet();

    await finished(2, 2);
    expect(await audience()).toBeUndefined();
    expect(await page.home()).toEqual([`who:${film}`]);
    expect(await page.rateList()).toEqual([film]);
    expect(await page.bell()).toMatchObject([{ id: `who:${film}`, read: false }]);
    expect((await labelEntries(db, new Date())).unlabelled.map(({ titleId }) => titleId)).toEqual([film]);
    // It is told of as for a new title
    expect(await pushed()).toBe(2);

    await page.answer(['alex']);
    expect((await audience())!.viewerIds).toEqual([page.ids.get('alex')]);
  });

  it('asks again of a title cleared from the notification centre before the answer', async () => {
    const page = await household(configured);
    await finished(-20);
    await page.request('/api/notifications/clear', { ids: [`who:${film}`] });
    expect(await page.bell()).toEqual([]);
    await page.answer('nobody');
    expect(await db.select().from(titleNotices)).toEqual([]);
    await finished(1, 2);
    expect(await page.bell()).toMatchObject([{ id: `who:${film}` }]);
  });

  it('offers every answer to each, keeps the ratings and says whose', async () => {
    const page = await household(configured);
    await finished(-20);
    await rate(page.ids.get('sam')!);
    expect(await page.answer('nobody')).toEqual({ saved: true, viewers: [], stays: ['sam'] });
    expect(await page.card('alex')).toMatchObject({ played: false, seen: false });
    expect((await page.card('alex')).watchedBy).toBeUndefined();
    expect(await db.select().from(titleOpinions)).toHaveLength(1);
    const inputs = await loadProfileInputs(db);
    for (const viewer of inputs.viewers) {
      const titlesOf = buildProfile(viewer, inputs, new Date()).exemplars.map(({ titleId }) => titleId);
      expect(titlesOf).toEqual(viewer.slug === 'sam' ? [film] : []);
    }
    // What another rated, but as of a title that nobody watched: not in the list of the library
    expect(await page.rateList('alex')).toEqual([]);
    const { labelled } = await page.label();
    expect(labelled).toMatchObject([{ titleId: film, audience: [], stays: ['sam'] }]);
  });

  it('can be changed and undone', async () => {
    const page = await household(configured);
    await finished(-20);
    await page.answer('nobody');
    expect((await page.answer(['sam'])).saved).toBe(false);
    expect((await page.request('/api/who/undo', { title: film })).status).toBe(204);
    expect(await audience()).toBeUndefined();

    await page.answer('nobody');
    expect((await page.request('/api/label', { title: film, viewers: ['alex'] })).status).toBe(204);
    expect((await audience())!.viewerIds).toEqual([page.ids.get('alex')]);
    expect((await page.request('/api/label', { title: film, viewers: 'nobody', seen: true })).status).toBe(204);
    expect(await audience()).toEqual(nobody);
    // The box alone keeps the answer
    expect((await page.request('/api/label', { title: film, seen: true })).status).toBe(204);
    expect(await audience()).toEqual(nobody);
    expect((await page.request('/api/label', { title: film, viewers: [] })).status).toBe(400);
    expect((await page.request('/api/who', { title: film, viewers: [] })).status).toBe(400);
  });

  it('is an answer to who did, where "I didn’t watch this" asks', async () => {
    const page = await household(configured);
    await finished(-20);
    await page.answer(['alex']);
    await rate(page.ids.get('alex')!);
    expect((await page.notWatched()).others).toHaveLength(configured.length - 1);
    expect(await page.notWatched('nobody')).toEqual({ stays: [] });
    expect(await audience()).toEqual(nobody);
    expect(await db.select().from(titleOpinions)).toEqual([]);
    expect((await page.request('/api/rate/alex/not-watched/undo', { title: film })).status).toBe(204);
    expect((await audience())!.viewerIds).toEqual([page.ids.get('alex')]);
    expect(await db.select().from(titleOpinions)).toHaveLength(1);
  });
});

describe('the list to go through (SPEC §8.3)', () => {
  it('tells the titles never played or only looked at from the watched, and changes none', async () => {
    const page = await household();
    await seen(1, -30);
    await page.request('/api/label', { title: film, viewers: ['alex'] });
    expect((await page.label()).labelled).toMatchObject([{ unplayed: true, audience: ['alex'] }]);
    await finished(-1);
    expect((await page.label()).labelled).toMatchObject([{ unplayed: false, audience: ['alex'] }]);
  });
});

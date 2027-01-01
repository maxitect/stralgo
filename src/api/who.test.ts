import { asc } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, sessionCookie, signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { readAudiences, writeManualAudience } from '../db/audiences.js';
import { activeViewers } from '../db/labels.js';
import { writeOpinion } from '../db/opinions.js';
import { externalWatches, librarySnapshots, titleAudiences, titleAudienceViewers, titleOpinions, titles } from '../db/schema/index.js';
import { proposeAudience, useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { notWatchedReplySchema, whoSavedSchema, whoSchema } from './schema/who.js';

const db = useTestDb();

const token = 'd'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const kim = { slug: 'kim', name: 'Kim' };
const [newest, older, listed] = ['tt9900001', 'tt9900002', 'tt9900003'] as const;
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

async function household(configured = [alex, sam]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB' });
  await ensureViewers(db, config);
  const ids = Object.fromEntries((await activeViewers(db)).map(({ slug, id }) => [slug, id])) as Record<string, number>;
  const hono = signedInApp({ token, config });
  const post = (path: string, body: unknown) =>
    hono.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const libraryCards = async (slug: string) =>
    ((await (await hono.request(`/api/rate/${slug}/questions?list=library`)).json()) as { questions: { id: string; ratedBy?: string[] }[] })
      .questions;
  return {
    ids,
    config,
    post,
    questions: async (slug?: string) =>
      whoSchema.parse(await (await hono.request(`/api/who${slug ? `/${slug}` : ''}`)).json()).questions,
    answer: async (title: string, viewers: string[]) =>
      whoSavedSchema.parse(await (await post('/api/who', { title, viewers })).json()),
    notWatched: async (slug: string, title: string, viewers?: string[]) =>
      notWatchedReplySchema.parse(await (await post(`/api/rate/${slug}/not-watched`, { title, viewers })).json()),
    undoNotWatched: (slug: string, title: string) => post(`/api/rate/${slug}/not-watched/undo`, { title }),
    library: async (slug: string) => (await libraryCards(slug)).map(({ id }) => id),
    libraryCards,
  };
}

const audience = async (title: string) => (await readAudiences(db, [title])).get(title)?.viewerIds;
const opinions = async () =>
  (await db.select().from(titleOpinions).orderBy(asc(titleOpinions.titleId), asc(titleOpinions.viewerId))).map(
    ({ titleId, viewerId, opinion }) => `${titleId} ${viewerId} ${opinion}`,
  );
const rate = (titleId: string, viewerId: number, opinion: 'liked' | 'skip' | 'interested' | 'not_interested') =>
  writeOpinion(db, { titleId, viewerId, opinion, updatedAt: daysAgo(100) });
const asked = (questions: z.infer<typeof whoSchema>['questions']) => questions.map(({ id, ask }) => `${id} ${ask}`);

async function play(titleId: string, days: number, counters = { timeWatched: 1, flaggedWatched: 1, timesWatched: 0 }) {
  await db.insert(librarySnapshots).values({
    titleId,
    name: titleId,
    stremioType: 'movie',
    removed: false,
    temp: false,
    mtime: daysAgo(days),
    lastWatched: daysAgo(days),
    timeOffset: 0,
    duration: 0,
    overallTimeWatched: 0,
    ...counters,
  });
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await db.insert(titles).values([
    { imdbId: newest, name: 'First Film', type: 'movie' },
    { imdbId: older, name: 'Second Film', type: 'movie' },
    { imdbId: listed, name: 'Third Film', type: 'movie' },
  ]);
  await play(older, 40);
  await play(newest, 1);
  await play(listed, 0, { timeWatched: 0, flaggedWatched: 0, timesWatched: 0 });
});

describe('who watched this', () => {
  it('asks who watched a title marked as watched by hand, and then how they liked it', async () => {
    const page = await household();
    // Later than the play, with the count and no time played
    await play(listed, 0, { timeWatched: 0, flaggedWatched: 0, timesWatched: 1 });
    expect(asked(await page.questions())).toEqual([`${listed} who`, `${newest} who`, `${older} who`]);
    await writeManualAudience(db, listed, [page.ids.alex!]);
    expect(asked(await page.questions('alex'))).toEqual([`${listed} how`, `${newest} who`, `${older} who`]);
    expect(asked(await page.questions('sam'))).toEqual([`${newest} who`, `${older} who`]);
  });

  it('asks about each played title with no audience, the latest first, and about no other', async () => {
    const page = await household();
    expect(asked(await page.questions())).toEqual([`${newest} who`, `${older} who`]);
    await proposeAudience(db, older, [page.ids.alex!], 'guess');
    expect(asked(await page.questions())).toEqual([`${newest} who`, `${older} who`]);
    await writeManualAudience(db, older, [page.ids.alex!]);
    expect(asked(await page.questions())).toEqual([`${newest} who`]);
  });

  it('settles a title with one answer, then asks who watched how they liked a recent one', async () => {
    const page = await household();
    expect(await page.answer(newest, ['alex', 'sam'])).toEqual({ saved: true, viewers: ['alex', 'sam'] });
    expect(await audience(newest)).toEqual([page.ids.alex, page.ids.sam]);
    expect(await db.$count(externalWatches)).toBe(0);
    expect(asked(await page.questions('sam'))).toEqual([`${newest} how`, `${older} who`]);
    await rate(newest, page.ids.sam!, 'skip');
    expect(asked(await page.questions('sam'))).toEqual([`${older} who`]);
    expect(asked(await page.questions('alex'))).toEqual([`${newest} how`, `${older} who`]);
    // Too long ago to ask how it was
    await page.answer(older, ['alex']);
    expect(asked(await page.questions('alex'))).toEqual([`${newest} how`]);
  });

  it('asks a lone viewer about the rating alone', async () => {
    const page = await household([alex]);
    expect(asked(await page.questions('alex'))).toEqual([`${newest} how`]);
    expect((await page.post('/api/who', { title: newest, viewers: ['alex'] })).status).toBe(400);
  });

  it('names a viewer who rated a title as seen, and nothing for a skip or a title never seen', async () => {
    const page = await household();
    const known = async () => Object.fromEntries((await page.questions()).map(({ id, known }) => [id, known]));
    await rate(newest, page.ids.sam!, 'liked');
    await rate(older, page.ids.sam!, 'skip');
    expect(await known()).toEqual({ [newest]: ['sam'], [older]: [] });
    await rate(older, page.ids.alex!, 'not_interested');
    await rate(older, page.ids.sam!, 'interested');
    expect(await known()).toEqual({ [newest]: ['sam'], [older]: [] });
    // A rating by everyone settles nothing and leaves everything to ask
    await rate(newest, page.ids.alex!, 'liked');
    expect((await known())[newest]).toEqual([]);
    expect(await db.$count(titleAudiences)).toBe(0);
  });

  it('highlights without storing anything', async () => {
    const page = await household();
    const [first] = await page.questions();
    expect(first!.guess).toEqual({ viewers: ['alex', 'sam'], when: null });
    expect(await db.$count(titleAudiences)).toBe(0);
  });

  it('keeps the first of two answers at once', async () => {
    const page = await household();
    const replies = await Promise.all([page.answer(newest, ['alex']), page.answer(newest, ['sam'])]);
    expect(replies.map(({ saved }) => saved).sort()).toEqual([false, true]);
    expect(replies[0]!.viewers).toEqual(replies[1]!.viewers);
  });

  it('cannot edit a label, or label a title that was not played', async () => {
    const page = await household();
    await writeManualAudience(db, newest, [page.ids.alex!]);
    expect(await page.answer(newest, ['sam'])).toEqual({ saved: false, viewers: ['alex'] });
    expect((await page.post('/api/who/undo', { title: newest })).status).toBe(409);
    expect(await audience(newest)).toEqual([page.ids.alex]);
    for (const body of [{ title: listed, viewers: ['alex'] }, { title: older, viewers: ['nobody'] }, { title: older, viewers: [] }]) {
      expect((await page.post('/api/who', body)).status).toBe(400);
    }
    expect(await db.$count(titleAudiences)).toBe(1);
  });

  it('takes back its own answer once, and not one changed since', async () => {
    const page = await household();
    await page.answer(newest, ['sam']);
    expect((await page.post('/api/who/undo', { title: newest })).status).toBe(204);
    expect(await audience(newest)).toBeUndefined();
    expect((await page.post('/api/who/undo', { title: newest })).status).toBe(409);

    await page.answer(newest, ['sam']);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await writeManualAudience(db, newest, [page.ids.alex!]);
    expect((await page.post('/api/who/undo', { title: newest })).status).toBe(409);
    expect(await audience(newest)).toEqual([page.ids.alex]);
  });

  it('lets a viewer answer for the household, and undoes only their own answer', async () => {
    const page = await household();
    await page.answer(newest, ['alex']);
    await createAccount('sam', 'user', page.ids.sam);
    const member = createApp({ token, config: page.config, authSecret });
    const headers = { cookie: await sessionCookie('sam'), 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
    const send = (path: string, body: unknown) => member.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
    expect((await send('/api/who/undo', { title: newest })).status).toBe(409);
    expect((await send('/api/who', { title: older, viewers: ['alex'] })).status).toBe(200);
    expect(await audience(newest)).toEqual([page.ids.alex]);
    expect(await audience(older)).toEqual([page.ids.alex]);
    expect((await send('/api/rate/alex/not-watched', { title: older })).status).toBe(403);
  });
});

describe('“I didn’t watch this”', () => {
  it('takes the viewer and their rating out, leaves the other, and can be undone', async () => {
    const page = await household();
    const { alex: a, sam: s } = page.ids as { alex: number; sam: number };
    await writeManualAudience(db, newest, [a, s]);
    await rate(newest, a, 'liked');
    await rate(newest, s, 'liked');
    await db.insert(externalWatches).values([{ titleId: newest, viewerId: a }, { titleId: newest, viewerId: s }]);
    const before = await opinions();

    expect(await page.notWatched('alex', newest)).toEqual({});
    expect(await audience(newest)).toEqual([s]);
    expect(await opinions()).toEqual([`${newest} ${s} liked`]);
    expect((await db.select().from(externalWatches)).map(({ viewerId }) => viewerId)).toEqual([s]);
    // It is no longer asked about as theirs, only as one Sam rated that they have not answered (SPEC §8.3)
    expect((await page.libraryCards('alex')).find(({ id }) => id === newest)?.ratedBy).toEqual(['Sam']);
    // Any answer to that, a skip too, is the last of it
    for (const given of ['skip', 'interested', 'liked'] as const) {
      await rate(newest, a, given);
      expect(await page.library('alex')).not.toContain(newest);
      await db.delete(titleOpinions);
    }
    // Where nobody has rated it, it does not come at all
    expect(await page.library('alex')).not.toContain(newest);
    await rate(newest, s, 'liked');
    expect(asked(await page.questions('alex'))).toEqual([`${older} who`]);

    expect((await page.undoNotWatched('alex', newest)).status).toBe(204);
    expect(await audience(newest)).toEqual([a, s]);
    expect(await opinions()).toEqual(before);
    expect(await db.$count(externalWatches)).toBe(2);
    expect((await page.undoNotWatched('alex', newest)).status).toBe(409);
  });

  it('asks who did watch it when nobody would be left, and changes nothing until told', async () => {
    const page = await household([alex, sam, kim]);
    const { alex: a, sam: s } = page.ids as { alex: number; sam: number };
    await writeManualAudience(db, newest, [a]);
    await rate(newest, a, 'liked');
    for (const title of [newest, older]) {
      expect((await page.notWatched('alex', title)).others?.map(({ slug }) => slug)).toEqual(['sam', 'kim']);
    }
    expect((await page.notWatched('alex', newest, ['alex'])).others).toHaveLength(2);
    expect(await audience(newest)).toEqual([a]);
    expect(await opinions()).toEqual([`${newest} ${a} liked`]);

    expect(await page.notWatched('alex', newest, ['sam', 'alex'])).toEqual({});
    expect(await audience(newest)).toEqual([s]);
    expect(await opinions()).toEqual([]);
    expect(await page.notWatched('alex', older, ['sam'])).toEqual({});
    expect((await page.undoNotWatched('alex', older)).status).toBe(204);
    expect(await audience(older)).toBeUndefined();
  });

  it('does not use the named viewers while others are left', async () => {
    const page = await household([alex, sam, kim]);
    const { alex: a, sam: s, kim: k } = page.ids as { alex: number; sam: number; kim: number };
    await writeManualAudience(db, newest, [a, s]);
    await page.notWatched('alex', newest, ['kim']);
    expect(await audience(newest)).toEqual([s]);
    await page.notWatched('alex', newest, ['kim']);
    expect(await audience(newest)).not.toContain(k);
  });

  it('leaves an audience given since when it is undone', async () => {
    const page = await household([alex, sam, kim]);
    const { alex: a, sam: s, kim: k } = page.ids as { alex: number; sam: number; kim: number };
    await writeManualAudience(db, newest, [a, s]);
    await page.notWatched('alex', newest);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await writeManualAudience(db, newest, [k]);
    expect((await page.undoNotWatched('alex', newest)).status).toBe(204);
    expect(await audience(newest)).toEqual([k]);
  });

  it('keeps a lone viewer’s title unrated and unasked, with no audience stored', async () => {
    const page = await household([alex]);
    await rate(newest, page.ids.alex!, 'liked');
    expect(await page.notWatched('alex', newest)).toEqual({});
    expect(await opinions()).toEqual([`${newest} ${page.ids.alex} skip`]);
    expect(await db.$count(titleAudiences)).toBe(0);
    expect(await db.$count(externalWatches)).toBe(0);
    expect(asked(await page.questions('alex'))).toEqual([]);
    expect(await page.library('alex')).not.toContain(newest);
    await page.undoNotWatched('alex', newest);
    expect(await opinions()).toEqual([`${newest} ${page.ids.alex} liked`]);
  });

  it('keeps an answer about a title they have not seen', async () => {
    const page = await household();
    const { alex: a, sam: s } = page.ids as { alex: number; sam: number };
    await rate(newest, a, 'not_interested');
    await page.answer(newest, ['alex', 'sam']);
    expect(await page.notWatched('alex', newest)).toEqual({});
    expect(await audience(newest)).toEqual([s]);
    expect(await opinions()).toEqual([`${newest} ${a} not_interested`]);
    await page.undoNotWatched('alex', newest);
    expect(await opinions()).toEqual([`${newest} ${a} not_interested`]);
  });
});

describe('a viewer who is no longer active', () => {
  const stored = async () =>
    (await db.select().from(titleAudienceViewers).orderBy(asc(titleAudienceViewers.viewerId))).map(({ viewerId }) => viewerId);

  it('is back in the label once an answer that replaced it is undone', async () => {
    const { ids } = await household([alex, sam, kim]);
    await writeManualAudience(db, newest, [ids.kim!]);
    const page = await household();
    expect((await page.answer(newest, ['alex'])).saved).toBe(true);
    expect((await page.post('/api/who/undo', { title: newest })).status).toBe(204);
    expect(await stored()).toEqual([ids.kim]);
  });

  it('stays in the label when another is taken out', async () => {
    const { ids } = await household([alex, sam, kim]);
    await writeManualAudience(db, newest, [ids.alex!, ids.sam!, ids.kim!]);
    const page = await household();
    await page.notWatched('alex', newest);
    expect(await stored()).toEqual([ids.sam, ids.kim]);
    await page.undoNotWatched('alex', newest);
    expect(await stored()).toEqual([ids.alex, ids.sam, ids.kim]);
    // Nobody active is left, so it asks
    await page.notWatched('sam', newest);
    expect(await page.notWatched('alex', newest, ['sam'])).toEqual({});
    expect(await stored()).toEqual([ids.sam, ids.kim]);
  });
});

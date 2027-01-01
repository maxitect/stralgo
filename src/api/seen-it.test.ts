import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccount, signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import {
  jobRequests,
  recommendationItems,
  recommendationRuns,
  seenRatings,
  titleOpinions,
  titles,
  users,
  verdicts,
  versionVerdicts,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { addVersionRun } from '../db/versions.js';
import { ensureViewers } from '../db/viewers.js';

const db = useTestDb();

const token = 'c'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const id = (n: number) => `tt${9900000 + n}`;
const NOW = new Date('2026-03-04T12:00:00Z');
const TAPPED = NOW.getTime() - 500;

async function app(configured = [alex, sam]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB', timezone: 'UTC' });
  await ensureViewers(db, config);
  const hono = signedInApp({ token, config });
  const send = (slug: string, body: Record<string, unknown>) =>
    hono.request(`/api/verdicts/${slug}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ at: TAPPED, ...body }),
    });
  const get = async <T>(path: string) => (await (await hono.request(path)).json()) as T;
  return {
    send,
    seen: (slug: string, card: string, level: string, at = TAPPED) => send(slug, { card, verdict: 'seen', level, at }),
    cards: async (slug: string) =>
      (await get<{ questions: { id: string }[] }>(`/api/verdicts/${slug}/questions?list=today&held=`)).questions,
    left: async (slug: string) => (await get<{ left: number }>(`/api/verdicts/${slug}/left`)).left,
    stats: () => get<{ weeks: { rows: Record<string, unknown>[] }[] }>('/api/verdict-stats'),
  };
}

async function run(numbers: number[], createdAt = new Date(NOW.getTime() - 3_600_000)) {
  const [made] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded', createdAt }).returning();
  await db
    .insert(recommendationItems)
    .values(numbers.map((n, index) => ({ runId: made!.id, rowId: 'picks', rank: index + 1, titleId: id(n), reason: `Reason ${n}` })));
  return made!.id;
}

const viewerId = async (slug: string) => (await db.select().from(viewers).where(eq(viewers.slug, slug)))[0]!.id;
const opinions = () => db.select().from(titleOpinions);
const history = () => db.select().from(verdicts).orderBy(asc(verdicts.id));
const ids = (cards: { id: string }[]) => cards.map((card) => card.id.split(':')[1]).toSorted();

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  await db.insert(titles).values(
    Array.from({ length: 20 }, (_, index) => ({ imdbId: id(index + 1), name: `Film ${index + 1}`, type: 'movie' as const })),
  );
});
afterEach(() => void vi.useRealTimers());

describe.each([
  ['one viewer', [alex]],
  ['two viewers', [alex, sam]],
])('a title seen, with %s', (_, household) => {
  it('stores the rating and the verdict with the tap’s time, once, and asks for a rebuild', async () => {
    const hono = await app(household);
    const runId = await run([1, 2]);
    expect(await hono.left('alex')).toBe(2);
    expect(await (await hono.seen('alex', `${runId}:${id(1)}`, 'loved')).json()).toEqual({ answered: 1 });
    // Sent again, as a phone does that lost the reply
    expect((await hono.seen('alex', `${runId}:${id(1)}`, 'loved')).status).toBe(200);
    const tapped = new Date(TAPPED);
    expect(await opinions()).toMatchObject([
      { titleId: id(1), opinion: 'loved', updatedAt: tapped, confirmedAt: tapped, givenBy: expect.any(String) as string },
    ]);
    expect(await history()).toMatchObject([{ verdict: 'seen', answeredAt: tapped }]);
    expect((await db.select().from(jobRequests)).map((one) => one.jobName)).toContain('rebuild');
    expect(ids(await hono.cards('alex'))).toEqual([id(2)]);
    expect(await hono.left('alex')).toBe(1);
  });

  it('gives a share over the others on Stats, with the number seen', async () => {
    const hono = await app(household);
    const numbers = Array.from({ length: 10 }, (_, index) => index + 1);
    const runId = await run(numbers);
    for (const n of numbers) {
      if (n <= 4) await hono.seen('alex', `${runId}:${id(n)}`, 'fine');
      else await hono.send('alex', { card: `${runId}:${id(n)}`, verdict: n <= 7 ? 'yes' : 'no' });
    }
    expect((await hono.stats()).weeks[0]!.rows).toMatchObject([{ verdicts: 10, seen: 4, yes: 3, share: 3 / 6 }]);
  });
});

describe('undoing a title seen', () => {
  it('leaves nothing behind where there was no answer', async () => {
    const hono = await app();
    const card = `${await run([1])}:${id(1)}`;
    await hono.seen('alex', card, 'liked', TAPPED);
    await hono.send('alex', { card, verdict: null, at: TAPPED + 100 });
    expect(await opinions()).toEqual([]);
    expect(await db.select().from(seenRatings)).toEqual([]);
    expect((await history()).map((row) => row.verdict)).toEqual(['seen', null]);
    expect(ids(await hono.cards('alex'))).toEqual([id(1)]);
  });

  it('puts back an earlier answer with its date', async () => {
    const hono = await app();
    const card = `${await run([1])}:${id(1)}`;
    const then = new Date('2026-01-05T10:00:00.250Z');
    const earlier = {
      titleId: id(1),
      viewerId: await viewerId('alex'),
      opinion: 'interested' as const,
      createdAt: then,
      updatedAt: then,
      confirmedAt: then,
      givenBy: null,
    };
    await db.insert(titleOpinions).values(earlier);
    await hono.seen('alex', card, 'liked');
    expect(await opinions()).toMatchObject([{ opinion: 'liked' }]);
    await hono.send('alex', { card, verdict: null, at: TAPPED + 100 });
    expect(await opinions()).toEqual([{ ...earlier, householdId: 1 }]);
  });

  it('leaves a rating given since', async () => {
    const hono = await app();
    const card = `${await run([1])}:${id(1)}`;
    await hono.seen('alex', card, 'liked');
    const later = new Date(TAPPED + 50);
    await db.update(titleOpinions).set({ opinion: 'loved', updatedAt: later, confirmedAt: later });
    await hono.send('alex', { card, verdict: null, at: TAPPED + 100 });
    expect(await opinions()).toMatchObject([{ opinion: 'loved' }]);
  });

  it('takes back nothing for a verdict that gave no rating', async () => {
    const hono = await app();
    const card = `${await run([1])}:${id(1)}`;
    await db.insert(titleOpinions).values({ titleId: id(1), viewerId: await viewerId('alex'), opinion: 'liked', updatedAt: new Date(TAPPED - 100) });
    await hono.send('alex', { card, verdict: 'yes' });
    await hono.send('alex', { card, verdict: null, at: TAPPED + 100 });
    expect(await opinions()).toMatchObject([{ opinion: 'liked' }]);
  });
});

describe('an undo that is of another tap', () => {
  it('leaves the rating where what it takes back is a verdict of another card, still open elsewhere', async () => {
    const hono = await app();
    const older = `${await run([1], new Date(NOW.getTime() - 7_200_000))}:${id(1)}`;
    const card = `${await run([1])}:${id(1)}`;
    await hono.seen('alex', card, 'liked');
    await hono.send('alex', { card: older, verdict: 'yes', at: TAPPED + 100 });
    await hono.send('alex', { card: older, verdict: null, at: TAPPED + 200 });
    expect(await opinions()).toMatchObject([{ opinion: 'liked' }]);

    await hono.send('alex', { card, verdict: null, at: TAPPED + 300 });
    expect(await opinions()).toEqual([]);
  });

  it.each(['yes', 'seen'])('by the admin, of a “%s” of theirs, leaves the viewer’s own rating and its undo', async (verdict) => {
    const hono = await app();
    const card = `${await run([1])}:${id(1)}`;
    const alexId = await viewerId('alex');
    await createAccount('boss', 'admin');
    await createAccount('alex', 'user', alexId);
    await db.update(users).set({ adminMayAnswer: true }).where(eq(users.username, 'alex'));
    const [boss] = await db.select().from(users).where(eq(users.username, 'boss'));
    const runId = Number(card.split(':')[0]);
    const mine = new Date(TAPPED);
    // The viewer's own, from their own phone
    await db.insert(titleOpinions).values({ titleId: id(1), viewerId: alexId, opinion: 'loved', updatedAt: mine, confirmedAt: mine });
    await db.insert(seenRatings).values({ titleId: id(1), viewerId: alexId, saidAt: mine });
    await db.insert(verdicts).values([
      { viewerId: alexId, titleId: id(1), runId, verdict: 'seen', answeredAt: mine },
      { viewerId: alexId, titleId: id(1), runId, verdict: verdict as 'yes', answeredAt: new Date(TAPPED - 100), givenBy: boss!.id },
    ]);
    expect((await hono.send('alex', { card, verdict: null, at: TAPPED + 200 })).status).toBe(200);
    expect((await history()).at(-1)).toMatchObject({ verdict: null, givenBy: boss!.id });
    expect(await opinions()).toMatchObject([{ opinion: 'loved', givenBy: null }]);
    expect(await db.select().from(seenRatings)).toHaveLength(1);
  });
});

describe('a title seen, sent wrong or for somebody', () => {
  it('needs how it was, and no other verdict takes it', async () => {
    const hono = await app();
    const card = `${await run([1])}:${id(1)}`;
    for (const body of [{ verdict: 'seen' }, { verdict: 'yes', level: 'liked' }, { verdict: null, level: 'liked' }, { verdict: 'seen', level: 'interested' }]) {
      expect((await hono.send('alex', { card, ...body })).status).toBe(400);
    }
    expect((await hono.seen('alex', `99:${id(1)}`, 'liked')).status).toBe(400);
    expect([await opinions(), await history()]).toEqual([[], []]);
  });

  it('keeps the older of two ratings out', async () => {
    const hono = await app();
    const card = `${await run([1])}:${id(1)}`;
    const newer = new Date(TAPPED + 100);
    await db.insert(titleOpinions).values({ titleId: id(1), viewerId: await viewerId('alex'), opinion: 'disliked', updatedAt: newer, confirmedAt: newer });
    await hono.seen('alex', card, 'loved');
    expect(await opinions()).toMatchObject([{ opinion: 'disliked' }]);
    expect(await history()).toMatchObject([{ verdict: 'seen' }]);
    expect(await db.select().from(seenRatings)).toEqual([]);
  });

  it('given by the admin never replaces the viewer’s own, and stores neither', async () => {
    const hono = await app();
    const card = `${await run([1, 2])}:${id(1)}`;
    const alexId = await viewerId('alex');
    await createAccount('boss', 'admin');
    await createAccount('alex', 'user', alexId);
    await db.update(users).set({ adminMayAnswer: true }).where(eq(users.username, 'alex'));
    const then = new Date(TAPPED - 100);
    await db.insert(titleOpinions).values({ titleId: id(1), viewerId: alexId, opinion: 'interested', updatedAt: then, confirmedAt: then });
    expect((await hono.seen('alex', card, 'disliked')).status).toBe(409);
    expect(await opinions()).toMatchObject([{ opinion: 'interested', givenBy: null }]);
    expect(await history()).toEqual([]);

    // One they have said nothing of takes it, marked as given
    expect((await hono.seen('alex', card.replace(id(1), id(2)), 'liked')).status).toBe(200);
    const given = (await opinions()).find((one) => one.titleId === id(2))!;
    expect(given.givenBy).not.toBeNull();
    expect((await history())[0]!.givenBy).toBe(given.givenBy);
  });
});

describe('a title seen, in a comparison', () => {
  it('is stored apart, tells no side, and is not asked about in a later run or comparison', async () => {
    const hono = await app();
    await run([1, 2]);
    const alexId = await viewerId('alex');
    const compare = (version: 'standard' | 'chance') =>
      addVersionRun(db, version, [{ viewerId: alexId, titleId: id(11), side: 'present' }, { viewerId: alexId, titleId: id(12), side: 'version' }]);
    await compare('standard');
    const card = (await hono.cards('alex')).find((one) => one.id.endsWith(id(11)))!;
    const reply = await hono.seen('alex', card.id, 'fine');
    expect(await reply.json()).toEqual({ answered: 1 });
    expect(await db.select().from(versionVerdicts)).toMatchObject([{ verdict: 'seen' }]);
    expect(await history()).toEqual([]);
    expect(await opinions()).toMatchObject([{ titleId: id(11), opinion: 'fine' }]);
    await compare('chance');
    await run([1, 11]);
    expect(ids(await hono.cards('alex'))).toEqual([id(1), id(12)]);
    expect((await hono.stats()).weeks).toEqual([]);

    await hono.send('alex', { card: card.id, verdict: null, at: TAPPED + 100 });
    expect(await opinions()).toEqual([]);
  });
});

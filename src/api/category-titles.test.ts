import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, sessionCookie } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import {
  categoryCalls,
  categoryCallTitles,
  categoryCorrections,
  categoryDefinitions,
  categoryRuns,
  categoryVersions,
  conceptTastes,
  genres,
  imdbRatings,
  jobRequests,
  keywords,
  titleCountries,
  titleGenres,
  titleImdbGenres,
  titleJudgements,
  titleKeywords,
  titleProbabilities,
  titles,
  users,
  viewers,
} from '../db/schema/index.js';
import { readListedTitles, readStatedTastes, readSubjectTitles } from '../db/tastes.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { listed } from '../engine/concepts.js';
import { placed } from '../engine/placed.js';
import { notificationsSchema } from './schema/notifications.js';
import type { summarySchema } from './schema/session.js';
import type { categoryTitlesSchema, tasteCardSchema, tasteQuestionsSchema } from './schema/tastes.js';
import { tasteChanges } from './taste-changes.js';

const db = useTestDb();
const people = [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }];
const [drama, comedy] = ['tt9900001', 'tt9900002'] as const;
let app: ReturnType<typeof createApp>;
let cookies: Map<string, string>;

/** A request of someone's own page. */
async function as(who: 'alex' | 'sam' | 'boss', path: string, body?: unknown, viewer = who === 'boss' ? 'alex' : who) {
  return app.request(`/api/tastes/${viewer}${path && `/${path}`}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie: cookies.get(who)!, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const listOf = async (who: 'alex' | 'sam', q = '') =>
  (await (await as(who, `titles?category=drama&q=${q}`)).json()) as z.infer<typeof categoryTitlesSchema>;
const put = (who: 'alex' | 'sam' | 'boss', title: string, belongs: boolean, viewer?: 'alex' | 'sam') =>
  as(who, 'titles', { category: 'drama', title, belongs }, viewer);
const members = async () => [...(await readListedTitles(listed.filter(({ slug }) => slug === 'drama'))).get('drama')!].sort();
const corrections = () => db.select().from(categoryCorrections);

async function household(viewersOf = people, accounts: ('alex' | 'sam')[] = ['alex', 'sam']) {
  const config = configSchema.parse({ viewers: viewersOf, region: 'GB' });
  await ensureViewers(config);
  const ids = new Map((await db.select().from(viewers)).map((one) => [one.slug, one.id]));
  await createAccount('boss', 'admin');
  for (const name of accounts) await createAccount(name, 'user', ids.get(name));
  cookies = new Map(await Promise.all(['boss', ...accounts].map(async (name) => [name, await sessionCookie(name)] as const)));
  app = createApp({ token: 'f'.repeat(64), config, authSecret });
  return ids;
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await db.insert(titles).values([
    { imdbId: drama, name: 'A Drama', type: 'movie', releaseDate: '2001-01-01' },
    { imdbId: comedy, name: 'A Comedy', type: 'series' },
  ]);
  await db.insert(imdbRatings).values({ imdbId: drama, averageRating: 7, voteCount: 10 });
  await db.insert(genres).values([{ id: 18, name: 'Drama' }, { id: 35, name: 'Comedy' }]);
  await db.insert(titleGenres).values([{ titleId: drama, genreId: 18 }, { titleId: comedy, genreId: 35 }]);
});

describe('correcting a category', () => {
  it('takes a title out for everyone, gives the card as it is now, and asks for new rows', async () => {
    await household();
    const response = await put('alex', drama, false);
    expect(response.status).toBe(200);
    expect((await response.json()) as z.infer<typeof tasteCardSchema>).toMatchObject({ id: 'c:drama', meta: '0 films · 0 series', posters: [] });
    expect(await members()).toEqual([]);
    expect((await readSubjectTitles(new Set(['drama']))).get('drama')).toEqual(new Set());
    expect(await db.select().from(jobRequests)).toMatchObject([{ jobName: 'rebuild' }, { jobName: 'mark-watched' }]);
    // It says nothing of anyone's taste
    expect(await db.$count(conceptTastes)).toBe(0);
    expect(await listOf('sam')).toMatchObject([{ id: drama, belongs: false, corrected: true, fixed: true }]);
  });

  it('is undone by whoever made it, and leaves no trace', async () => {
    await household();
    await put('alex', drama, false);
    expect(await listOf('alex')).toMatchObject([{ belongs: false, corrected: true, fixed: false }]);
    await put('alex', drama, true);
    expect(await corrections()).toEqual([]);
    expect(await members()).toEqual([drama]);
  });

  it('puts a title in from the search', async () => {
    await household();
    expect(await listOf('alex', 'comedy')).toMatchObject([{ id: comedy, name: 'A Comedy', about: 'Series', belongs: false, corrected: false }]);
    await put('alex', comedy, true);
    expect(await members()).toEqual([drama, comedy]);
    await put('alex', comedy, false);
    expect(await corrections()).toEqual([]);
  });

  it('says when IMDb is the reason, against the judgement, and gives way to a person', async () => {
    await household();
    const [version] = await db.insert(categoryVersions).values({ hash: 'x' }).returning();
    await db.insert(categoryDefinitions).values({ versionId: version!.id, category: 'drama', definition: 'x' });
    const [ran] = await db.insert(categoryRuns).values({ kind: 'all', versionId: version!.id, model: 'x', startedAt: new Date() }).returning();
    const [call] = await db
      .insert(categoryCalls)
      .values({ runId: ran!.id, batched: false, reservedUsd: 0, openedAt: new Date() })
      .returning();
    await db.insert(categoryCallTitles).values({ callId: call!.id, titleId: drama, inputHash: 'x', request: 0, number: 1 });
    await db.insert(titleJudgements).values({ titleId: drama, callId: call!.id });
    expect(await members()).toEqual([]);

    await db.insert(titleImdbGenres).values([{ titleId: drama, genre: 'Drama' }, { titleId: comedy, genre: 'Comedy' }]);
    expect(await listOf('alex')).toMatchObject([{ id: drama, belongs: true, imdbGenre: 'Drama', corrected: false }]);
    expect(await listOf('alex', 'comedy')).toMatchObject([{ id: comedy, belongs: false, imdbGenre: null }]);
    await put('alex', drama, false);
    expect(await listOf('sam')).toMatchObject([{ id: drama, belongs: false, corrected: true }]);
    expect(await members()).toEqual([]);
    // Taken back, it is IMDb's genre that decides again
    await put('alex', drama, true);
    expect(await corrections()).toEqual([]);
    expect(await members()).toEqual([drama]);
  });

  it('shows the probability that Jev gave, and what it is not enough for', async () => {
    await household();
    const [version] = await db.insert(categoryVersions).values({ hash: 'x' }).returning();
    await db.insert(categoryDefinitions).values({ versionId: version!.id, category: 'drama', definition: 'x', cut: 0.75 });
    const [ran] = await db.insert(categoryRuns).values({ kind: 'all', versionId: version!.id, model: 'x', provider: 'jev' }).returning();
    const [call] = await db.insert(categoryCalls).values({ runId: ran!.id, batched: false, reservedUsd: 0 }).returning();
    await db.insert(categoryCallTitles).values([drama, comedy].map((titleId, i) => ({ callId: call!.id, titleId, inputHash: 'x', request: i, number: 1 })));
    await db.insert(titleJudgements).values([drama, comedy].map((titleId) => ({ titleId, callId: call!.id })));
    await db.insert(titleProbabilities).values([
      { titleId: drama, category: 'drama', probability: 0.91 },
      { titleId: comedy, category: 'drama', probability: 0.62 },
    ]);
    expect(await members()).toEqual([drama]);
    expect(await listOf('alex')).toMatchObject([{ id: drama, belongs: true, probability: 0.91 }]);
    expect(await listOf('alex', 'comedy')).toMatchObject([{ id: comedy, belongs: false, probability: 0.62 }]);
  });

  it('of someone else is the admin’s alone to undo, for a member with and without an account of their own', async () => {
    await household(people, ['alex']);
    await put('alex', drama, false);
    // The admin answers for Sam, who has no account
    expect((await put('boss', drama, true, 'sam')).status).toBe(200);
    expect(await corrections()).toEqual([]);

    await createAccount('sam', 'user', (await db.select().from(viewers).where(eq(viewers.slug, 'sam')))[0]!.id);
    cookies.set('sam', await sessionCookie('sam'));
    await put('alex', drama, false);
    const refused = await put('sam', drama, true);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'Someone else here decided this. The admin can change it.' });
    expect(await members()).toEqual([]);
    // Saying the same is no quarrel
    expect((await put('sam', drama, false)).status).toBe(200);
  });

  it('of comedies carries over to British comedies, which can be put right by themselves too', async () => {
    await household();
    await db.insert(titleCountries).values([{ titleId: drama, countryCode: 'GB' }, { titleId: comedy, countryCode: 'GB' }]);
    await db.insert(titleImdbGenres).values({ titleId: comedy, genre: 'Comedy' });
    const say = (category: string, title: string, belongs: boolean) => as('alex', 'titles', { category, title, belongs });
    const british = async () => [...(await readListedTitles(placed)).get('british-comedy')!].sort();
    const comedies = async () => [...(await readListedTitles(listed.filter(({ slug }) => slug === 'comedy'))).get('comedy')!].sort();
    expect(await british()).toEqual([comedy]);

    await say('comedy', comedy, false);
    await say('comedy', drama, true);
    expect(await british()).toEqual([drama]);
    await say('comedy', comedy, true);
    await say('comedy', drama, false);
    expect(await corrections()).toEqual([]);

    // A title of its own to take out and put in, which the wider category does not feel
    expect(await (await say('british-comedy', comedy, false)).json()).toMatchObject({ id: 'c:british-comedy', meta: '0 films · 0 series' });
    await say('british-comedy', drama, true);
    expect([await british(), await comedies()]).toEqual([[drama], [comedy]]);
    const listing = (await (await as('alex', 'titles?category=british-comedy')).json()) as z.infer<typeof categoryTitlesSchema>;
    expect(listing.map(({ id, belongs, corrected }) => [id, belongs, corrected]).sort()).toEqual([[drama, true, true], [comedy, false, true]]);

    // Taken back, it is what it was sorted by, with what was said of the wider one
    await say('comedy', comedy, false);
    await say('british-comedy', comedy, true);
    await say('british-comedy', comedy, false);
    await say('british-comedy', drama, false);
    expect((await corrections()).map(({ category, titleId, belongs }) => `${category} ${titleId} ${belongs}`)).toEqual([`comedy ${comedy} false`]);
    expect(await british()).toEqual([]);
  });

  it('outlives the account that made it', async () => {
    await household();
    await put('alex', drama, false);
    await db.delete(users).where(eq(users.username, 'alex'));
    expect(await corrections()).toMatchObject([{ titleId: drama, belongs: false, userId: null }]);
    expect(await members()).toEqual([]);
  });

  it('works in a household of one', async () => {
    await household([people[0]!], ['alex']);
    await put('alex', drama, false);
    expect(await members()).toEqual([]);
  });

  it.each([
    [{ category: 'studio-1', title: drama, belongs: false }],
    [{ category: 'magic', title: drama, belongs: false }],
    [{ category: 'drama', title: 'tt9999999', belongs: false }],
    [{ category: 'drama', title: drama }],
  ])('refuses %j', async (body) => {
    await household();
    expect((await as('alex', 'titles', body)).status).toBe(400);
    expect(await corrections()).toEqual([]);
  });

  it.each(['titles', 'titles?category=nothing', 'titles?category=drama&q=%00'])('refuses to list %s', async (path) => {
    await household();
    expect((await as('alex', path)).status).toBe(400);
  });
});

describe('answers about concepts that have left the list', () => {
  const migration = readFileSync('src/db/migrations/0035_merged_category_answers.sql', 'utf8');
  type Answers = Record<string, 'love' | 'fine' | 'less' | 'never' | 'skip'>;
  async function answered(answers: Answers) {
    const ids = await household();
    await db.insert(conceptTastes).values(Object.entries(answers).map(([concept, answer]) => ({ viewerId: ids.get('alex')!, concept, answer })));
    await db.execute(sql.raw(migration));
  }
  const answer = (concept: string, said: string) => as('alex', '', { subject: `c:${concept}`, answer: said, at: Date.now() });
  const request = async (path: string, body?: unknown) =>
    app.request(`/api/notifications${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie: cookies.get('alex')!, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const centre = async () => notificationsSchema.parse(await (await request('')).json()).items;
  /** What is still to be told: in the notification centre, unless it was cleared there. */
  const told = async () => [...(await tasteChanges((await db.select().from(viewers).where(eq(viewers.slug, 'alex')))[0]!.id)).values()].flat();
  const shown = async () => (await centre()).flatMap((item) => (item.kind === 'tastes' ? item.changes : []));
  const read = async () => request('/clear', { ids: (await centre()).map(({ id }) => id) });
  const acting = async () => (await readStatedTastes()).concepts.map(({ concept, answer }) => `${concept} ${answer}`);

  it('go over to the merged one when both were the same, and the viewer is told', async () => {
    await answered({ biography: 'never', 'true-story': 'never' });
    expect(await acting()).toEqual(['true-stories never']);
    expect(await shown()).toEqual(await told());
    expect(await told()).toEqual([
      '“Life stories” and “Based on a true story” are one now: “True stories and real lives”. You said Never to both, and that still counts. There is nothing to do.',
    ]);
  });

  it.each<[Answers, string]>([
    [{ biography: 'love', 'true-story': 'never' }, 'You said Love it to “Life stories” and Never to “Based on a true story”, which no longer counts. Please answer “True stories and real lives”.'],
    [{ school: 'less' }, 'You said Less of this to “School and teenagers”, which no longer counts. Please answer “School and growing up”.'],
    [{ survival: 'never' }, '“Survival and disaster” is two now: “Disasters” and “Survival”. You said Never, which no longer counts. Please answer “Disasters” and “Survival”.'],
    [{ slapstick: 'love' }, 'The category “Slapstick” was removed. You said Love it, which is no longer used. Your answers to other categories still count. There is nothing to do.'],
  ])('act on nothing else, and the viewer is told: %j', async (answers, text) => {
    await answered(answers);
    expect(await acting()).toEqual([]);
    const [said, ...more] = await told();
    expect(said).toContain(text);
    expect(more).toEqual([]);
  });

  it('point to the answer the viewer has given since', async () => {
    await answered({ magic: 'love', fantasy: 'never' });
    expect(await acting()).toEqual(['fantasy never']);
    expect((await told())[0]).toBe('“Magic and witches” is part of “Fantasy” now. You said Love it, which no longer counts. Your answer to “Fantasy” does. There is nothing to do.');
  });

  it('are told of until read, and a skip never', async () => {
    await answered({ biography: 'skip', 'true-story': 'skip', magic: 'fine', drama: 'love' });
    expect(await told()).toHaveLength(1);
    await answer('fantasy', 'never');
    expect(await told()).toEqual([]);
    expect(await acting()).toEqual(['fantasy never', 'drama love']);
  });

  it('are dropped once read, but for those that wait for a new answer', async () => {
    await answered({ slapstick: 'never', survival: 'never', biography: 'love', 'true-story': 'love' });
    expect(await told()).toHaveLength(3);
    expect(await shown()).toEqual(await told());
    expect((await read()).status).toBe(204);
    expect(await shown()).toEqual([]);
    expect(await told()).toEqual([expect.stringContaining('Please answer “Disasters” and “Survival”.')]);
    await answer('disasters', 'never');
    expect(await told()).toEqual([expect.stringContaining('Please answer “Survival”.')]);
    await answer('survival-stories', 'skip');
    expect(await told()).toEqual([]);
  });

  it('put what to answer first, and on the home page, until it is answered', async () => {
    await answered({ survival: 'never' });
    await db.insert(keywords).values([{ id: 1, name: 'disaster movie' }, { id: 2, name: 'wilderness survival' }]);
    await db.insert(titleKeywords).values([{ titleId: drama, keywordId: 1 }, { titleId: comedy, keywordId: 2 }]);
    const asked = async () =>
      ((await (await as('alex', 'questions?list=concepts')).json()) as z.infer<typeof tasteQuestionsSchema>).questions.map(({ id }) => id);
    const left = async () =>
      ((await (await app.request('/api/summary/alex', { headers: { cookie: cookies.get('alex')! } })).json()) as z.infer<typeof summarySchema>)
        .tastesToAnswer;
    expect((await asked()).slice(0, 2).sort()).toEqual(['c:disasters', 'c:survival-stories']);
    expect(await left()).toBe(2);
    await read();
    expect((await asked()).slice(0, 2).sort()).toEqual(['c:disasters', 'c:survival-stories']);
    await answer('disasters', 'never');
    expect((await asked())[0]).toBe('c:survival-stories');
    await answer('survival-stories', 'never');
    expect(await left()).toBe(0);
  });
});

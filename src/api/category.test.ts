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
  companies,
  conceptTastes,
  genres,
  imdbRatings,
  jobRequests,
  keywords,
  networks,
  personRoleTallies,
  people as peopleTable,
  titleCategories,
  titleCompanies,
  titleCountries,
  titleGenres,
  titleImdbGenres,
  titleJudgements,
  titleKeywords,
  titleNetworks,
  titlePeople,
  titleWikipediaCategories,
  titleProbabilities,
  titles,
  users,
  wikipediaCategories,
  viewers,
} from '../db/schema/index.js';
import { readListedTitles, readStatedTastes, readSubjectTitles } from '../db/tastes.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { listed } from '../engine/concepts.js';
import { placed } from '../engine/placed.js';
import { notificationsSchema } from './schema/notifications.js';
import type { summarySchema } from './schema/session.js';
import type { categoryPageSchema, categoryPlaceSchema, categorySearchSchema, titleCategoriesSchema } from './schema/category.js';
import type { tasteQuestionsSchema } from './schema/tastes.js';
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
type Who = 'alex' | 'sam' | 'boss';
type Page = z.infer<typeof categoryPageSchema>;
type Found = z.infer<typeof categorySearchSchema>;
const call = (who: Who, path: string, body?: unknown) =>
  app.request(`/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie: cookies.get(who)!, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const read = async <T>(who: Who, path: string) => (await (await call(who, path)).json()) as T;
const pageOf = (who: Who, category = 'drama') => read<Page>(who, `category/${category}`);
const find = (who: Who, q: string, category = 'drama') => read<Found>(who, `category/${category}/search?q=${q}`);
const put = (who: Who, title: string, belongs: boolean | null, category = 'drama') => call(who, `category/${category}`, { title, belongs });
/** What the title's own page says of it, by category. */
const ofTitle = async (who: Who, title: string) =>
  new Map((await read<z.infer<typeof titleCategoriesSchema>>(who, `title/${title}/categories`)).map((one) => [one.key, one.place]));
const members = async () => [...(await readListedTitles(db, listed.filter(({ slug }) => slug === 'drama'))).get('drama')!].sort();
const corrections = () => db.select().from(categoryCorrections);

async function household(viewersOf = people, accounts: ('alex' | 'sam')[] = ['alex', 'sam']) {
  const config = configSchema.parse({ viewers: viewersOf, region: 'GB' });
  await ensureViewers(db, config);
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

describe('a category’s page', () => {
  it('lists its titles, the best known first, a part at a time', async () => {
    await household();
    const many = Array.from({ length: 70 }, (_, i) => `tt99100${String(i).padStart(2, '0')}`);
    await db.insert(titles).values(many.map((imdbId, i) => ({ imdbId, name: `Film ${i}`, type: 'movie' as const })));
    await db.insert(imdbRatings).values(many.map((imdbId, i) => ({ imdbId, averageRating: 7, voteCount: 1000 - i })));
    await db.insert(titleGenres).values(many.map((titleId) => ({ titleId, genreId: 18 })));
    const page = await pageOf('alex');
    expect(page).toMatchObject({ subject: 'c:drama', name: 'Drama', about: '71 films', correctable: true, total: 71, corrected: [] });
    expect(page.titles.map(({ id }) => id)).toEqual(many.slice(0, 60));
    const rest = await read<Page>('alex', 'category/drama?from=60');
    expect(rest.titles.map(({ id }) => id)).toEqual([...many.slice(60), drama]);
  });

  it('finds titles in it, and the others apart', async () => {
    await household();
    expect(await find('alex', 'comedy')).toMatchObject({ titles: [], others: [{ id: comedy, place: { belongs: false } }], close: false });
    expect(await find('alex', 'drama')).toMatchObject({ titles: [{ id: drama, name: 'A Drama', about: 'Film · 2001', place: { belongs: true } }], others: [] });
  });

  it('of a person, a studio and a channel shows theirs, with nothing to put right', async () => {
    await household();
    await db.insert(peopleTable).values({ id: 7, name: 'Ottoline Brask' });
    await db.insert(titlePeople).values({ titleId: drama, personId: 7, role: 'cast', billingOrder: 0 });
    await db.insert(companies).values({ id: 3, name: 'Brask Films' });
    await db.insert(titleCompanies).values({ titleId: drama, companyId: 3 });
    await db.insert(networks).values({ id: 4, name: 'Brask One' });
    await db.insert(titleNetworks).values({ titleId: comedy, networkId: 4 });
    for (const [id, name, title] of [['p7', 'Ottoline Brask', drama], ['studio-3', 'Brask Films', drama], ['channel-4', 'Brask One', comedy]]) {
      const page = await read<Page>('alex', `category/${id}`);
      expect(page).toMatchObject({ subject: id === 'p7' ? id : `c:${id}`, name, correctable: false, total: 1, titles: [{ id: title }] });
      expect(page.titles[0]!.place).toBeUndefined();
      expect((await call('alex', `category/${id}`, { title, belongs: false })).status).toBe(400);
      expect((await read<Found>('alex', `category/${id}/search?q=a`)).others).toEqual([]);
    }
    await db.update(peopleTable).set({ imdbId: 'nm0000007', factsFetchedAt: new Date() }).where(eq(peopleTable.id, 7));
    await db.insert(personRoleTallies).values({ personId: 7, role: 'composer', titles: 0, weight: 5 });
    expect(await read<Page>('alex', 'category/p7')).toMatchObject({ imdbId: 'nm0000007', roles: 'Composer' });
  });

  it.each(['p999', 'nothing', 'studio-999', 'magic', 'c:drama', 'p7x'])('is not there for %s', async (id) => {
    await household();
    expect((await call('alex', `category/${id}`)).status).toBe(404);
    expect((await call('alex', `category/${id}/search?q=a`)).status).toBe(404);
  });
});

describe('correcting a category', () => {
  it('takes a title out for everyone, says how it stands, and asks for new rows', async () => {
    await household();
    const response = await put('alex', drama, false);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ belongs: false, by: 'person', says: 'Taken out by you', fixed: false } satisfies z.infer<typeof categoryPlaceSchema>);
    expect(await members()).toEqual([]);
    expect((await readSubjectTitles(db, new Set(['drama']))).get('drama')).toEqual(new Set());
    expect(await db.select().from(jobRequests)).toMatchObject([{ jobName: 'rebuild' }, { jobName: 'mark-watched' }]);
    // It says nothing of anyone's taste
    expect(await db.$count(conceptTastes)).toBe(0);
    expect(await pageOf('sam')).toMatchObject({
      total: 0,
      titles: [],
      corrected: [{ id: drama, place: { belongs: false, says: 'Taken out by someone else here', fixed: true } }],
    });
  });

  it('is followed by the genres under the title’s name', async () => {
    await household();
    const genresOf = async (title: string) =>
      [
        (await read<{ genres: string[] }>('boss', `title/${title}`)).genres,
        (await read<{ card: { genres: string[] } }>('sam', `rate/sam/title/${title}`)).card.genres,
      ];
    expect(await genresOf(drama)).toEqual([['Drama'], ['Drama']]);
    await put('alex', drama, false);
    await put('alex', drama, true, 'horror');
    expect(await genresOf(drama)).toEqual([['Horror'], ['Horror']]);
    expect(await genresOf(comedy)).toEqual([['Comedy'], ['Comedy']]);
    await put('alex', drama, null);
    await put('alex', drama, null, 'horror');
    expect(await genresOf(drama)).toEqual([['Drama'], ['Drama']]);
  });

  it('is undone by whoever made it, and leaves no trace', async () => {
    await household();
    await put('alex', drama, false);
    expect(await (await put('alex', drama, null)).json()).toMatchObject({ belongs: true, by: 'rules' });
    expect(await corrections()).toEqual([]);
    expect(await members()).toEqual([drama]);
    // Nothing to take back is no error
    expect((await put('alex', drama, null)).status).toBe(200);
  });

  it('is undone also where the title is sorted the same by now', async () => {
    await household();
    await put('alex', comedy, true);
    await db.insert(titleImdbGenres).values({ titleId: comedy, genre: 'Drama' });
    expect(await (await put('alex', comedy, null)).json()).toMatchObject({ belongs: true, by: 'imdb' });
    expect(await corrections()).toEqual([]);
  });

  it('puts a title in, from the category’s side and from its own', async () => {
    await household();
    expect((await ofTitle('alex', comedy)).get('drama')).toMatchObject({ belongs: false, by: 'rules', says: 'Not in it' });
    await put('alex', comedy, true);
    expect(await members()).toEqual([drama, comedy]);
    expect((await ofTitle('alex', comedy)).get('drama')).toMatchObject({ belongs: true, says: 'Put in by you', fixed: false });
    expect((await ofTitle('sam', comedy)).get('drama')).toMatchObject({ belongs: true, says: 'Put in by someone else here', fixed: true });
    await put('alex', comedy, false);
    expect(await corrections()).toEqual([]);
  });

  /** A judgement of the titles for drama, by Claude or by Jev. */
  async function judged(provider: 'api' | 'jev', titleIds: string[]) {
    const [version] = await db.insert(categoryVersions).values({ hash: provider }).returning();
    await db
      .insert(categoryDefinitions)
      .values(['drama', 'comedy'].map((category) => ({ versionId: version!.id, category, definition: 'x', cut: provider === 'jev' ? 0.75 : null })));
    const [ran] = await db.insert(categoryRuns).values({ kind: 'import', versionId: version!.id, model: 'x', provider, finishedAt: new Date() }).returning();
    const [made] = await db.insert(categoryCalls).values({ runId: ran!.id, batched: false, reservedUsd: 0 }).returning();
    await db.insert(categoryCallTitles).values(titleIds.map((titleId, i) => ({ callId: made!.id, titleId, inputHash: 'x', request: i, number: 1 })));
    await db.insert(titleJudgements).values(titleIds.map((titleId) => ({ titleId, callId: made!.id })));
  }

  it('says who says so: a person, IMDb, the model or the rules, on both pages', async () => {
    await household();
    const others = ['tt9900003', 'tt9900004', 'tt9900005', 'tt9900006', 'tt9900007', 'tt9900008'] as const;
    const [byPerson, byImdb, byModel, byJev, notByJev, notByModel] = others;
    await db.insert(titles).values(others.map((imdbId) => ({ imdbId, name: `Drama ${imdbId}`, type: 'movie' as const })));
    // The rules would put each in, so that only the order tells who is named
    await db.insert(titleGenres).values(others.map((titleId) => ({ titleId, genreId: 18 })));
    await judged('api', [byPerson, byImdb, byModel, notByModel]);
    await db.insert(titleCategories).values([byPerson, byImdb, byModel].map((titleId) => ({ titleId, category: 'drama', verdict: 'about' as const, reason: 'A family falls apart' })));
    await judged('jev', [byJev, notByJev]);
    await db.insert(titleProbabilities).values([{ titleId: byJev, category: 'drama', probability: 0.91 }, { titleId: notByJev, category: 'drama', probability: 0.62 }, { titleId: notByJev, category: 'comedy', probability: 0.9 }]);
    await db.insert(titleImdbGenres).values([byPerson, byImdb].map((titleId) => ({ titleId, genre: 'Drama' })));
    await put('alex', byPerson, false);

    const expected = {
      [drama]: { belongs: true, by: 'rules', says: 'Found by its genres and keywords' },
      [byPerson]: { belongs: false, by: 'person', says: 'Taken out by you' },
      [byImdb]: { belongs: true, by: 'imdb', says: 'IMDb lists it as Drama' },
      [byModel]: { belongs: true, by: 'model', says: 'The AI model says: A family falls apart' },
      [byJev]: { belongs: true, by: 'model', says: 'Jev gives it 91%' },
      [notByJev]: { belongs: false, by: 'model', says: 'Not in it. Jev gives it 62%' },
      [notByModel]: { belongs: false, by: 'model', says: 'Not in it, says the AI model' },
    };
    const { titles: inIt, others: rest } = await find('alex', 'drama');
    expect(Object.fromEntries([...inIt, ...rest].map(({ id, place }) => [id, place]))).toMatchObject(expected);
    for (const [id, place] of Object.entries(expected)) expect((await ofTitle('alex', id)).get('drama')).toMatchObject(place);
    expect(await members()).toEqual([drama, byImdb, byModel, byJev]);
  });

  it('says so where the rules go by a name of Wikipedia’s alone', async () => {
    await household();
    const [named] = await db.insert(wikipediaCategories).values({ name: '2000s murder mystery films' }).returning();
    await db.insert(titleWikipediaCategories).values([drama, comedy].map((titleId) => ({ titleId, categoryId: named!.id })));
    // Whodunnits are mysteries, by whatever name
    await db.insert(genres).values({ id: 9648, name: 'Mystery' }).onConflictDoNothing();
    await db.insert(titleGenres).values([drama, comedy].map((titleId) => ({ titleId, genreId: 9648 })));
    await db.insert(keywords).values({ id: 1, name: 'whodunit' });
    await db.insert(titleKeywords).values({ titleId: drama, keywordId: 1 });
    expect((await ofTitle('alex', comedy)).get('whodunnit')).toMatchObject({ belongs: true, by: 'rules', says: 'Found by what Wikidata or Wikipedia calls it' });
    expect((await ofTitle('alex', drama)).get('whodunnit')).toMatchObject({ belongs: true, by: 'rules', says: 'Found by its genres and keywords' });
  });

  it('of someone else is the admin’s alone to undo', async () => {
    await household();
    await put('alex', drama, false);
    const refused = await put('sam', drama, null);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'Someone else here decided this. The admin can change it.' });
    expect((await put('sam', drama, true)).status).toBe(403);
    expect(await members()).toEqual([]);
    // Saying the same is no quarrel
    expect((await put('sam', drama, false)).status).toBe(200);
    expect((await ofTitle('boss', drama)).get('drama')).toMatchObject({ says: 'Taken out by someone else here', fixed: false });
    expect((await put('boss', drama, null)).status).toBe(200);
    expect(await corrections()).toEqual([]);
  });

  it('of comedies carries over to British comedies, which say which half is wrong and can be put right by themselves', async () => {
    await household();
    await db.insert(titleCountries).values([{ titleId: drama, countryCode: 'GB' }, { titleId: comedy, countryCode: 'GB' }]);
    await db.insert(titleImdbGenres).values({ titleId: comedy, genre: 'Comedy' });
    const abroad = 'tt9900003';
    await db.insert(titles).values({ imdbId: abroad, name: 'A Comedy Abroad', type: 'series' });
    await db.insert(titleGenres).values({ titleId: abroad, genreId: 35 });
    const british = async () => [...(await readListedTitles(db, placed)).get('british-comedy')!].sort();
    const comedies = async () => [...(await readListedTitles(db, listed.filter(({ slug }) => slug === 'comedy'))).get('comedy')!].sort();
    const said = async (title: string) => (await ofTitle('alex', title)).get('british-comedy');
    expect(await british()).toEqual([comedy]);
    expect(await pageOf('alex', 'british-comedy')).toMatchObject({
      madeOf: { categories: [{ key: 'comedy', name: 'Comedy' }], country: 'British' },
      titles: [{ id: comedy, place: { belongs: true, by: 'others', says: 'In Comedy, and British' } }],
    });
    expect(await said(abroad)).toMatchObject({ belongs: false, by: 'others', says: 'In Comedy, but not known to be British' });
    expect(await said(drama)).toMatchObject({ belongs: false, by: 'others', says: 'Not in Comedy' });

    await put('alex', comedy, false, 'comedy');
    await put('alex', drama, true, 'comedy');
    expect(await british()).toEqual([drama]);
    expect(await said(comedy)).toMatchObject({ belongs: false, says: 'Not in Comedy' });
    await put('alex', comedy, null, 'comedy');
    await put('alex', drama, null, 'comedy');
    expect(await corrections()).toEqual([]);

    // A title of its own to take out and put in, which the wider category does not feel
    await put('alex', comedy, false, 'british-comedy');
    await put('alex', drama, true, 'british-comedy');
    expect([await british(), await comedies()]).toEqual([[drama], [comedy, abroad]]);
    const { corrected } = await pageOf('alex', 'british-comedy');
    expect(corrected.map(({ id, place }) => [id, place?.says]).sort()).toEqual([[drama, 'Put in by you'], [comedy, 'Taken out by you']]);

    // Taken back, it is what it was sorted by, with what was said of the wider one
    await put('alex', comedy, false, 'comedy');
    await put('alex', comedy, null, 'british-comedy');
    await put('alex', drama, null, 'british-comedy');
    expect((await corrections()).map(({ category, titleId, belongs }) => `${category} ${titleId} ${belongs}`)).toEqual([`comedy ${comedy} false`]);
    expect(await british()).toEqual([]);
  });

  it('of a language says its rule and what each title is, and can be put right', async () => {
    await household();
    const [hindi, tamil] = ['tt9900011', 'tt9900012'] as const;
    await db.insert(titles).values([
      { imdbId: hindi, name: 'A Hindi Film', type: 'movie', originalLanguage: 'hi' },
      { imdbId: tamil, name: 'A Tamil Film', type: 'movie', originalLanguage: 'ta' },
    ]);
    await db.insert(titleCountries).values([hindi, tamil].map((titleId) => ({ titleId, countryCode: 'IN' })));
    const inIt = async (slug: string) => (await pageOf('alex', slug)).titles.map(({ id }) => id).sort();
    const page = await pageOf('alex', 'bollywood');
    expect(page).toMatchObject({
      name: 'Bollywood',
      about: '1 film',
      correctable: true,
      spoken: 'Films whose original language is Hindi and that were made in India',
      titles: [{ id: hindi, place: { belongs: true, by: 'others', says: 'A film in Hindi, made in India' } }],
    });
    expect(page.madeOf).toBeUndefined();
    expect((await pageOf('alex', 'indian-languages')).spoken).toBe('Films and series whose original language is one of India and that were made in India');
    expect((await pageOf('alex', 'chinese')).spoken).toBe('Films and series whose original language is Chinese or Cantonese');
    expect(await inIt('indian-languages')).toEqual([hindi, tamil]);
    const said = await ofTitle('alex', tamil);
    expect(said.get('bollywood')).toMatchObject({ belongs: false, by: 'others', says: 'A film in Tamil, made in India' });
    expect(said.get('japanese')).toMatchObject({ belongs: false, says: 'A film in Tamil' });
    expect((await ofTitle('alex', drama)).get('bollywood')).toMatchObject({ belongs: false, says: 'Its original language is not known' });

    await put('alex', tamil, true, 'bollywood');
    await put('alex', hindi, false, 'bollywood');
    expect([await inIt('bollywood'), await inIt('indian-languages')]).toEqual([[tamil], [hindi, tamil]]);
    expect((await ofTitle('alex', tamil)).get('bollywood')).toMatchObject({ belongs: true, by: 'person', says: 'Put in by you' });
    await put('alex', tamil, null, 'bollywood');
    await put('alex', hindi, null, 'bollywood');
    expect(await corrections()).toEqual([]);
    expect(await inIt('bollywood')).toEqual([hindi]);
  });

  it('outlives the account that made it', async () => {
    await household();
    await put('alex', drama, false);
    await db.delete(users).where(eq(users.username, 'alex'));
    expect(await corrections()).toMatchObject([{ titleId: drama, belongs: false, userId: null }]);
    expect(await members()).toEqual([]);
    expect((await ofTitle('boss', drama)).get('drama')).toMatchObject({ says: 'Taken out by hand' });
  });

  it('works in a household of one', async () => {
    await household([people[0]!], ['alex']);
    await put('alex', drama, false);
    expect(await members()).toEqual([]);
  });

  it.each([
    ['studio-1', { title: drama, belongs: false }],
    ['magic', { title: drama, belongs: false }],
    ['drama', { title: 'tt9999999', belongs: false }],
    ['drama', { title: drama }],
  ])('refuses %s %j', async (category, body) => {
    await household();
    expect((await call('alex', `category/${category}`, body)).status).toBe(400);
    expect(await corrections()).toEqual([]);
  });

  it.each(['category/drama?from=x', 'category/drama/search?q=%00'])('refuses to read %s', async (path) => {
    await household();
    expect((await call('alex', path)).status).toBe(400);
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
  const told = async () => [...(await tasteChanges(db, (await db.select().from(viewers).where(eq(viewers.slug, 'alex')))[0]!.id)).values()].flat();
  const shown = async () => (await centre()).flatMap((item) => (item.kind === 'tastes' ? item.changes : []));
  const clear = async () => request('/clear', { ids: (await centre()).map(({ id }) => id) });
  const acting = async () => (await readStatedTastes(db)).concepts.map(({ concept, answer }) => `${concept} ${answer}`);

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
    expect((await clear()).status).toBe(204);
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
    await clear();
    expect((await asked()).slice(0, 2).sort()).toEqual(['c:disasters', 'c:survival-stories']);
    await answer('disasters', 'never');
    expect((await asked())[0]).toBe('c:survival-stories');
    await answer('survival-stories', 'never');
    expect(await left()).toBe(0);
  });
});

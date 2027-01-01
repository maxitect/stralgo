import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccount, signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import {
  companies,
  companyTastes,
  conceptTastes,
  currentModel,
  embeddingModels,
  genres,
  imdbRatings,
  jobRequests,
  keywords,
  keywordTastes,
  librarySnapshots,
  networks,
  networkTastes,
  neverCandidates,
  neverChecks,
  people,
  personTastes,
  tasteOffers,
  titleCompanies,
  titleCountries,
  titleEmbeddings,
  titleGenres,
  titleKeywords,
  titleNetworks,
  titleOpinions,
  titlePeople,
  titles,
  users,
} from '../db/schema/index.js';
import { readNeverTitles } from '../db/tastes.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';

const db = useTestDb();

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const DAY_MS = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY_MS);
const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => `tt97000${from + i}`);
// Behind the `never`, and others
const held = range(10, 6);
const others = range(30, 3);

type Card = { id: string; name: string; check?: { id: string; name: string }; doubt?: object; posters?: string[]; titles?: string[] };

async function pages(household = [alex, sam]) {
  const config = configSchema.parse({ viewers: household, region: 'GB', timezone: 'Europe/London' });
  await ensureViewers(db, config);
  const app = signedInApp({ token: 'e'.repeat(64), config });
  const get = async (path: string) => (await app.request(`/api/${path}`)).json();
  const post = async (path: string, body: unknown) =>
    (await app.request(`/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status;
  return {
    post,
    discover: async (slug = 'alex', asked = '') =>
      ((await get(`rate/${slug}/questions?list=discover&held=${asked}`)) as { questions: Card[] }).questions,
    offered: async (slug = 'alex') => ((await get(`tastes/${slug}/offer`)) as { card?: Card }).card,
    tab: async (list: string, slug = 'alex') => ((await get(`tastes/${slug}/questions?list=${list}`)) as { questions: Card[] }).questions,
    rate: (title: string, opinion: string | null, slug = 'alex') => post(`rate/${slug}`, { title, opinion, at: Date.now(), everyLevel: true }),
  };
}

/** Each kind of `never`, with the id of its card, its name and the tab that asks about it. */
const kinds = [
  ['person', 'p7', 'Robin Invented', 'people'],
  ['keyword', 'c:keyword-7', 'invented place', 'concepts'],
  ['studio', 'c:studio-7', 'Invented Studio', 'studios'],
  ['channel', 'c:channel-7', 'Invented Channel', 'studios'],
  ['language', 'c:bollywood', 'Bollywood', 'concepts'],
  ['genre', 'c:horror', 'Horror', 'concepts'],
  ['universe', 'c:star-wars', 'Star Wars', 'studios'],
] as const;

async function refuse(subject: string, viewerId = 1, answeredAt = ago(60)) {
  const given = { viewerId, answer: 'never' as const, answeredAt, confirmedAt: answeredAt };
  const id = 7;
  if (subject === 'p7') return db.insert(personTastes).values({ ...given, personId: id });
  if (subject === 'c:keyword-7') return db.insert(keywordTastes).values({ ...given, keywordId: id });
  if (subject === 'c:studio-7') return db.insert(companyTastes).values({ ...given, companyId: id });
  if (subject === 'c:channel-7') return db.insert(networkTastes).values({ ...given, networkId: id });
  return db.insert(conceptTastes).values({ ...given, concept: subject.slice(2) });
}
const likes = (titleIds: string[], viewerId = 1) =>
  db.insert(titleOpinions).values(titleIds.map((titleId) => ({ titleId, viewerId, opinion: 'liked' as const, updatedAt: ago(90) })));

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(db, { viewers: [alex, sam] });
  const all = [...held, ...others];
  await db.insert(titles).values(all.map((imdbId) => ({ imdbId, name: `Film ${imdbId}`, type: 'movie' as const })));
  await db.insert(imdbRatings).values(all.map((imdbId, i) => ({ imdbId, averageRating: 8, voteCount: 90_000 - i })));
  await db.insert(embeddingModels).values(currentModel);
  await db.insert(titleEmbeddings).values(
    all.map((titleId, i) => ({
      titleId,
      modelId: currentModel.id,
      embedding: Array.from({ length: currentModel.dimension }, (_, at) => (at === i ? 1 : 0)),
      documentHash: 'synthetic',
    })),
  );
  await db.insert(people).values({ id: 7, name: 'Robin Invented' });
  await db.insert(keywords).values({ id: 7, name: 'invented place' });
  await db.insert(companies).values({ id: 7, name: 'Invented Studio' });
  await db.insert(networks).values({ id: 7, name: 'Invented Channel' });
});

/** Puts the held titles under the subject. */
async function mark(subject: string) {
  if (subject === 'p7') await db.insert(titlePeople).values(held.map((titleId) => ({ titleId, personId: 7, role: 'director' as const })));
  if (subject === 'c:keyword-7') await db.insert(titleKeywords).values(held.map((titleId) => ({ titleId, keywordId: 7 })));
  if (subject === 'c:studio-7') await db.insert(titleCompanies).values(held.map((titleId) => ({ titleId, companyId: 7 })));
  if (subject === 'c:channel-7') await db.insert(titleNetworks).values(held.map((titleId) => ({ titleId, networkId: 7 })));
  if (subject === 'c:horror') {
    await db.insert(genres).values({ id: 27, name: 'Horror' });
    await db.insert(titleGenres).values(held.map((titleId) => ({ titleId, genreId: 27 })));
  }
  if (subject === 'c:star-wars') {
    await db.insert(keywords).values({ id: 391469, name: 'invented galaxy' });
    await db.insert(titleKeywords).values(held.map((titleId) => ({ titleId, keywordId: 391469 })));
  }
  if (subject === 'c:bollywood') {
    for (const titleId of held) {
      await db.update(titles).set({ originalLanguage: 'hi' }).where(eq(titles.imdbId, titleId));
      await db.insert(titleCountries).values({ titleId, countryCode: 'IN' });
    }
  }
}

describe('a title behind a never, on Discover', () => {
  const candidate = held[2]!;
  const ids = (cards: Card[]) => cards.map(({ id }) => id).sort();

  it.each(kinds)('of a %s is the one that was found for a check, first and with its reason, and no other', async (_, subject, name) => {
    await mark(subject);
    const { discover } = await pages();
    await refuse(subject);
    expect(ids(await discover())).toEqual(others);
    await db.insert(neverCandidates).values({ viewerId: 1, titleId: candidate });
    const cards = await discover();
    expect(cards[0]).toMatchObject({ id: candidate, check: { id: subject, name } });
    expect(ids(cards.slice(1))).toEqual(others);
    expect(cards.slice(1).every(({ check }) => check === undefined)).toBe(true);
    // Held by the page already
    expect(ids(await discover('alex', candidate))).toEqual(others);
    // Behind a second one too
    const second = subject === 'p7' ? 'c:keyword-7' : 'p7';
    await mark(second);
    await refuse(second);
    expect(ids(await discover())).toEqual(others);
  });

  it.each([[[alex, sam]], [[alex]]])('is asked of who said never alone, with one viewer and with two', async (household) => {
    await mark('p7');
    const { discover, rate, post } = await pages(household);
    await refuse('p7');
    await db.insert(neverCandidates).values({ viewerId: 1, titleId: candidate });
    expect((await discover())[0]!.check).toBeDefined();
    if (household.length > 1) {
      expect((await discover('sam')).some(({ check }) => check)).toBe(false);
      // Nor does Sam's own never bring them Alex's, or what Sam says of the title take it from Alex
      await refuse('p7', 2);
      expect((await discover('sam')).some(({ check }) => check)).toBe(false);
      await post('rate/sam/check', { title: candidate });
      await rate(candidate, 'not_interested', 'sam');
      expect(await db.select().from(neverChecks)).toEqual([]);
      expect((await discover())[0]!.id).toBe(candidate);
    }
  });

  it('is asked about no more once the turn has passed, and stands until it is answered', async () => {
    await mark('p7');
    const { discover, post, rate } = await pages();
    await refuse('p7');
    await db.insert(neverCandidates).values([{ viewerId: 1, titleId: candidate }, { viewerId: 1, titleId: held[3]! }]);
    const asked = async () => (await discover()).filter(({ check }) => check).map(({ id }) => id);
    expect(await post('rate/alex/check', { title: held[3] })).toBe(204);
    expect(await db.select().from(neverChecks)).toEqual([]);
    expect(await post('rate/alex/check', { title: candidate })).toBe(204);
    expect(await db.select().from(neverChecks)).toMatchObject([{ viewerId: 1, titleId: candidate, personId: 7, stillAt: null }]);
    expect(await asked()).toEqual([candidate]);
    await rate(candidate, 'interested');
    expect(await asked()).toEqual([]);
    expect(await readNeverTitles(db, 1)).toContain(candidate);
    await rate(candidate, null);
    expect(await asked()).toEqual([candidate]);
  });

  it('counts as asked where the answer alone says so, as after a time offline, and from when it was given', async () => {
    await mark('p7');
    const { discover, post } = await pages();
    await refuse('p7');
    await db.insert(neverCandidates).values([{ viewerId: 1, titleId: candidate }, { viewerId: 1, titleId: held[3]! }]);
    const at = Date.now() - 5 * DAY_MS;
    const answer = { title: candidate, opinion: 'not_interested', at, everyLevel: true };
    expect(await post('rate/alex', { ...answer, check: true })).toBe(200);
    expect(await db.select().from(neverChecks)).toMatchObject([{ titleId: candidate, personId: 7, checkedAt: new Date(at), stillAt: null }]);
    expect(ids(await discover())).toEqual(others);
    // Neither one found in a search, nor one that no never keeps out
    expect(await post('rate/alex', { ...answer, title: held[4] })).toBe(200);
    expect(await post('rate/alex', { ...answer, title: others[0], check: true })).toBe(200);
    expect(await db.$count(neverChecks)).toBe(1);
  });

  it('gives way to the next where it is in the library by now, asked about before or not', async () => {
    await mark('p7');
    const { discover, post } = await pages();
    await refuse('p7');
    await db.insert(neverCandidates).values([{ viewerId: 1, titleId: candidate }, { viewerId: 1, titleId: held[3]! }]);
    const save = (titleId: string) =>
      db.insert(librarySnapshots).values({
        titleId, name: titleId, stremioType: 'movie', removed: false, temp: false, mtime: ago(1),
        timesWatched: 0, flaggedWatched: 0, timeWatched: 0, overallTimeWatched: 0, timeOffset: 0, duration: 0,
      });
    await save(candidate);
    expect((await discover())[0]).toMatchObject({ id: held[3], check: { id: 'p7' } });
    await post('rate/alex/check', { title: held[3] });
    await db.update(neverChecks).set({ checkedAt: ago(40) });
    await save(held[3]!);
    await db.insert(neverCandidates).values({ viewerId: 1, titleId: held[4]! });
    expect((await discover())[0]).toMatchObject({ id: held[4], check: { id: 'p7' } });
  });

  it('is not asked, nor offered to think again about, by who answers for somebody with a word of their own', async () => {
    await mark('p7');
    const { discover, offered, post } = await pages();
    await refuse('p7');
    await likes(held.slice(3));
    await db.insert(neverCandidates).values({ viewerId: 1, titleId: candidate });
    expect((await discover())[0]!.check).toBeDefined();
    expect((await offered())?.doubt).toBeDefined();
    await createAccount('alex', 'user', 1);
    await db.update(users).set({ adminMayAnswer: true }).where(eq(users.username, 'alex'));
    expect((await discover()).some(({ check }) => check)).toBe(false);
    expect(await offered()).toBeUndefined();
    for (const answer of ['still', 'less', 'back']) expect(await post('tastes/alex/never', { subject: 'p7', answer })).toBe(409);
    expect(await db.select().from(personTastes)).toMatchObject([{ answer: 'never', givenBy: null }]);
  });

  it('is left unanswered by "Still never", which can be undone', async () => {
    await mark('p7');
    const { discover, post } = await pages();
    await refuse('p7');
    await db.insert(neverCandidates).values({ viewerId: 1, titleId: candidate });
    const jobs = await db.$count(jobRequests);
    // Without the page having said that it asked
    expect(await post('tastes/alex/never', { subject: 'p7', answer: 'still', title: candidate })).toBe(204);
    expect(await db.select().from(neverChecks)).toMatchObject([{ titleId: candidate, stillAt: expect.any(Date) }]);
    expect(await db.select().from(titleOpinions)).toEqual([]);
    expect(await db.select().from(personTastes)).toMatchObject([{ answer: 'never' }]);
    expect(ids(await discover())).toEqual(others);
    expect(await post('tastes/alex/never/undo', { subject: 'p7' })).toBe(204);
    expect((await discover())[0]!.id).toBe(candidate);
    expect(await post('tastes/alex/never/undo', { subject: 'p7' })).toBe(409);
    expect(await db.$count(jobRequests)).toBe(jobs);
    expect(await post('tastes/alex/never', { subject: 'p7', answer: 'still', title: others[0] })).toBe(409);
  });
});

describe('a never that the answers speak against', () => {
  it.each(kinds)('of a %s is offered with what was liked, on Rate and in its tab, with three answers and their undo', async (_, subject, name, list) => {
    await mark(subject);
    const { offered, tab, post } = await pages();
    await refuse(subject);
    await likes(held.slice(0, 2));
    expect(await offered()).toBeUndefined();
    await likes(held.slice(2, 3));
    const card = await offered();
    expect(card).toMatchObject({ id: subject, name, doubt: { liked: 3, seen: 3, wanted: 0 } });
    expect([...card!.titles!].sort()).toEqual(held.slice(0, 3).map((id) => `Film ${id}`));
    expect(card!.posters).toHaveLength(3);
    expect((await tab(list))[0]).toEqual(card);
    for (const other of ['people', 'concepts', 'studios'].filter((one) => one !== list)) {
      expect((await tab(other)).some(({ doubt }) => doubt)).toBe(false);
    }

    const stored = async () => [
      ...(await db.select().from(personTastes)),
      ...(await db.select().from(conceptTastes)),
      ...(await db.select().from(companyTastes)),
      ...(await db.select().from(networkTastes)),
      ...(await db.select().from(keywordTastes)),
    ];
    const before = await stored();
    const say = (answer: string) => post('tastes/alex/never', { subject, answer });
    for (const [answer, left] of [['still', [{ answer: 'never' }]], ['less', [{ answer: 'less' }]], ['back', []]] as const) {
      const jobs = await db.$count(jobRequests);
      expect(await say(answer)).toBe(204);
      expect(await stored()).toMatchObject([...left]);
      expect((await readNeverTitles(db, 1)).size).toBe(answer === 'still' ? held.length : 0);
      expect((await offered())?.doubt).toBeUndefined();
      if (answer === 'still') expect(await db.$count(jobRequests)).toBe(jobs);
      else expect(await say('still')).toBe(409);
      expect(await post('tastes/alex/never/undo', { subject })).toBe(204);
      expect(await stored()).toEqual(before);
      expect(await offered()).toEqual(card);
    }
  });

  it('is told once on each page and once a day, and no other offer beside it', async () => {
    await mark('p7');
    const { offered, tab, post } = await pages();
    await refuse('p7');
    await likes(held);
    const show = (page: string, kind = 'doubted') => post('tastes/alex/offer', { subject: 'p7', kind, page });
    expect(await show('rate', 'refused')).toBe(400);
    expect(await show('rate')).toBe(204);
    expect(await offered()).toBeUndefined();
    expect((await tab('people'))[0]!.doubt).toBeDefined();
    await show('tastes');
    expect((await tab('people')).some(({ doubt }) => doubt)).toBe(false);
    expect(await post('tastes/alex/offer', { subject: 'c:horror', kind: 'doubted', page: 'rate' })).toBe(400);
    expect(await db.select().from(tasteOffers)).toMatchObject([{ kind: 'doubted', personId: 7 }]);
  });

  it.each([[[alex, sam]], [[alex]]])('is each viewer’s own, with one viewer and with two', async (household) => {
    await mark('p7');
    const { offered } = await pages(household);
    await refuse('p7');
    await likes(held);
    expect((await offered())?.id).toBe('p7');
    if (household.length === 1) return;
    expect(await offered('sam')).toBeUndefined();
    await refuse('p7', 2);
    expect(await offered('sam')).toBeUndefined();
    await db.delete(titleOpinions);
    await likes(held, 2);
    expect(await offered()).toBeUndefined();
    expect((await offered('sam'))?.id).toBe('p7');
  });

  it('can be undone over midnight', async () => {
    await mark('p7');
    const { post } = await pages();
    await refuse('p7', 1, new Date('2026-05-01T00:00:00Z'));
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-07-06T22:59:50Z') });
    try {
      await post('tastes/alex/never', { subject: 'p7', answer: 'still' });
      const kept = async () => (await db.select().from(tasteOffers).orderBy(asc(tasteOffers.offeredOn))).map(({ offeredOn, keptAt }) => [offeredOn, keptAt !== null]);
      expect(await kept()).toEqual([['2026-07-06', true]]);
      vi.setSystemTime(Date.parse('2026-07-06T23:00:10Z'));
      expect(await post('tastes/alex/never/undo', { subject: 'p7' })).toBe(204);
      expect(await kept()).toEqual([['2026-07-06', false]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for the days that a never rests', async () => {
    await mark('p7');
    const { offered } = await pages();
    await refuse('p7', 1, ago(params.never_rest_days - 1));
    await likes(held);
    expect(await offered()).toBeUndefined();
  });
});

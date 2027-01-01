import { asc, eq, inArray } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { writeManualAudience } from '../db/audiences.js';
import {
  companies,
  conceptTastes,
  currentModel,
  embeddingModels,
  externalWatches,
  genres,
  imdbRatings,
  jobRequests,
  keywords,
  librarySnapshots,
  networks,
  networkTastes,
  keywordTastes,
  companyTastes,
  people,
  personTastes,
  recommendationItems,
  recommendationRuns,
  titleCompanies,
  titleCountries,
  titleEmbeddings,
  titleGenres,
  titleKeywords,
  titleNetworks,
  titleOpinions,
  titlePeople,
  titles,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';

const db = useTestDb();

const token = 'c'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const [film, series, finished, listed] = ['tt9900001', 'tt9900002', 'tt9900003', 'tt9900004'] as const;

async function app(configured = [alex, sam]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB' });
  await ensureViewers(db, config);
  const hono = signedInApp({ token, config });
  const base = `/api/rate`;
  return {
    get: (path: string) => hono.request(`${base}/${path}`),
    page: (path: string) => hono.request(path),
    post: (slug: string, body: unknown) =>
      hono.request(`${base}/${slug}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    raw: (path: string) => hono.request(path),
  };
}

type Card = { id: string; name: string; type: string; year?: string; genres: string[]; poster: string; played: boolean; seen: boolean; watchedBy?: string[]; note?: string; opinion?: string; earlier?: string; marked?: boolean };
const questions = async (response: Response) => (await response.json()) as { answered: number; questions: Card[]; left?: number };
const stored = async () =>
  (await db.select().from(titleOpinions).orderBy(asc(titleOpinions.titleId), asc(titleOpinions.viewerId))).map(
    (row) => `${row.titleId} ${row.viewerId} ${row.opinion} ${row.updatedAt.getTime()}`,
  );
const answer = (title: string, opinion: string | null, at = Date.now()) => ({ title, opinion, at });

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(db, { viewers: [alex, sam] });
  await db.insert(titles).values([
    { imdbId: film, name: 'First <Film>', type: 'movie', releaseDate: '2001-02-03' },
    { imdbId: series, name: 'Second Series', type: 'series' },
    { imdbId: finished, name: 'Third Film', type: 'movie' },
    { imdbId: listed, name: 'Fourth Film', type: 'movie' },
  ]);
  await db.insert(genres).values([{ id: 1, name: 'Drama' }]);
  await db.insert(titleGenres).values([{ titleId: film, genreId: 1 }]);
  await db.insert(imdbRatings).values([film, series, finished, listed].map((imdbId, i) => ({ imdbId, averageRating: 7, voteCount: 1000 - i })));
  await db.insert(embeddingModels).values(currentModel);
  await db.insert(titleEmbeddings).values(
    [film, series, finished, listed].map((titleId, i) => ({
      titleId,
      modelId: currentModel.id,
      embedding: Array.from({ length: currentModel.dimension }, (_, at) => (at === i ? 1 : 0)),
      documentHash: 'synthetic',
    })),
  );
  const snapshot = { stremioType: 'movie', removed: false, temp: false, mtime: new Date(Date.UTC(2026, 0, 1)), timeWatched: 0, timeOffset: 0, duration: 0, overallTimeWatched: 0 };
  await db.insert(librarySnapshots).values([
    { ...snapshot, titleId: finished, name: finished, timesWatched: 1, flaggedWatched: 1, lastWatched: new Date(Date.UTC(2026, 1, 1)) },
    { ...snapshot, titleId: listed, name: listed, timesWatched: 0, flaggedWatched: 0 },
  ]);
});

describe('what a viewer never wants', () => {
  const ids = async (response: Response) => (await questions(response)).questions.map(({ id }) => id).sort();
  type Id = number;
  // Each makes the film, and nothing else, a title of what is refused
  const kinds: [string, () => Promise<unknown>, (viewerId: Id) => Promise<unknown>][] = [
    ['genre', () => db.insert(genres).values({ id: 27, name: 'Horror' }).then(() => db.insert(titleGenres).values({ titleId: film, genreId: 27 })),
      async (viewerId) => db.insert(conceptTastes).values({ viewerId, concept: 'horror', answer: 'never' })],
    ['cinema', () => db.update(titles).set({ originalLanguage: 'hi' }).where(eq(titles.imdbId, film)).then(() => db.insert(titleCountries).values({ titleId: film, countryCode: 'IN' })),
      async (viewerId) => db.insert(conceptTastes).values({ viewerId, concept: 'bollywood', answer: 'never' })],
    ['person', () => db.insert(people).values({ id: 7, name: 'Kim Invented' }).then(() => db.insert(titlePeople).values({ titleId: film, personId: 7, role: 'director' })),
      async (viewerId) => db.insert(personTastes).values({ viewerId, personId: 7, answer: 'never' })],
    ['studio', () => db.insert(companies).values({ id: 3, name: 'Invented Films' }).then(() => db.insert(titleCompanies).values({ titleId: film, companyId: 3 })),
      async (viewerId) => db.insert(companyTastes).values({ viewerId, companyId: 3, answer: 'never' })],
    ['channel', () => db.insert(networks).values({ id: 4, name: 'Invented TV' }).then(() => db.insert(titleNetworks).values({ titleId: film, networkId: 4 })),
      async (viewerId) => db.insert(networkTastes).values({ viewerId, networkId: 4, answer: 'never' })],
    ['keyword', () => db.insert(keywords).values({ id: 5, name: 'invented place' }).then(() => db.insert(titleKeywords).values({ titleId: film, keywordId: 5 })),
      async (viewerId) => db.insert(keywordTastes).values({ viewerId, keywordId: 5, answer: 'never' })],
  ];

  it.each(kinds)('of a %s is asked about no more, by the viewer who said it, and still found and answered', async (_, mark, refuse) => {
    const { get, post } = await app();
    await mark();
    const [alexId] = (await db.select().from(viewers).orderBy(asc(viewers.position))).map(({ id }) => id);
    expect(await ids(await get('alex/questions?list=discover'))).toEqual([film, series]);
    await refuse(alexId!);
    expect(await ids(await get('alex/questions?list=discover'))).toEqual([series]);
    expect(await ids(await get('sam/questions?list=discover'))).toEqual([film, series]);

    expect(((await (await get('alex/search?q=First')).json()) as Card[]).map(({ id }) => id)).toContain(film);
    expect((await post('alex', answer(film, 'liked'))).status).toBe(200);
    expect(await stored()).toHaveLength(1);
    await post('alex', answer(film, null, Date.now() + 1));
    for (const table of [conceptTastes, personTastes, companyTastes, networkTastes, keywordTastes]) await db.delete(table);
    expect(await ids(await get('alex/questions?list=discover'))).toEqual([film, series]);
  });

  it('is not asked because another rated it, and is asked about in the library all the same', async () => {
    const { get } = await app();
    await db.update(titles).set({ originalLanguage: 'ja' }).where(inArray(titles.imdbId, [film, finished]));
    const [alexId, samId] = (await db.select().from(viewers).orderBy(asc(viewers.position))).map(({ id }) => id);
    const more = Array.from({ length: params.question_spread_count }, (_, i) => `tt99100${String(i).padStart(2, '0')}`);
    await db.insert(titles).values(more.map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
    await db.insert(titleOpinions).values([
      ...more.map((titleId) => ({ titleId, viewerId: alexId!, opinion: 'fine' as const })),
      { titleId: film, viewerId: samId!, opinion: 'favourite' },
    ]);
    expect(await ids(await get('alex/questions?list=discover'))).toEqual([film, series]);
    await db.insert(conceptTastes).values({ viewerId: alexId!, concept: 'japanese', answer: 'never' });
    expect(await ids(await get('alex/questions?list=discover'))).toEqual([series]);
    expect(await ids(await get('alex/questions?list=library'))).toContain(finished);
    // A narrower answer goes first, here as in the rows
    await db.insert(keywords).values({ id: 1, name: 'anime' });
    await db.insert(titleKeywords).values({ titleId: film, keywordId: 1 });
    await db.insert(conceptTastes).values({ viewerId: alexId!, concept: 'anime', answer: 'skip' });
    expect(await ids(await get('alex/questions?list=discover'))).toEqual([series]);
    await db.update(conceptTastes).set({ answer: 'fine' }).where(eq(conceptTastes.concept, 'anime'));
    expect(await ids(await get('alex/questions?list=discover'))).toEqual([film, series]);
  });

  it('works in a household of one', async () => {
    const { get } = await app([alex]);
    await db.update(titles).set({ originalLanguage: 'ko' }).where(eq(titles.imdbId, film));
    const [only] = await db.select().from(viewers).where(eq(viewers.slug, 'alex'));
    await db.insert(conceptTastes).values({ viewerId: only!.id, concept: 'korean', answer: 'never' });
    expect(await ids(await get('alex/questions?list=discover'))).toEqual([series]);
  });
});

describe('rate page', () => {
  it('gives each viewer a page that names neither a viewer nor the token', async () => {
    const { page } = await app();
    for (const { slug } of [alex, sam]) {
      const response = await page(`/rate/${slug}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('referrer-policy')).toBe('same-origin');
      const policy = response.headers.get('content-security-policy');
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain("img-src 'self' data: https://images.metahub.space https://live.metahub.space https://image.tmdb.org;");
      const html = await response.text();
      expect(html).not.toMatch(/\b(Alex|Sam)\b/);
      expect(html).not.toContain(token);
    }
  });

  it('is not found for an unknown or inactive viewer', async () => {
    const { get, page } = await app([alex]);
    expect((await page('/rate/alex')).status).toBe(200);
    expect((await page('/rate/sam')).status).toBe(404);
    for (const path of ['sam/answers', 'sam/questions?list=discover', 'nobody/answers']) {
      expect((await get(path)).status).toBe(404);
    }
  });

  it('asks about titles outside the library, with what the card shows', async () => {
    const { get } = await app();
    const reply = await questions(await get('alex/questions?list=discover'));
    expect(reply.questions.map((card) => card.id).sort()).toEqual([film, series]);
    expect(reply.questions.find((card) => card.id === film)).toEqual({
      id: film,
      name: 'First <Film>',
      type: 'movie',
      year: '2001',
      genres: ['Drama'],
      poster: `https://images.metahub.space/poster/medium/${film}/img`,
      art: `https://images.metahub.space/background/small/${film}/img`,
      facts: { rating: 7, votes: 1000, makers: [], cast: [] },
      played: false,
      seen: false,
    });
    expect((await get('alex/questions?list=nothing')).status).toBe(400);
  });

  it('asks about the library titles of the viewer, the finished first, leaving out held and answered ones', async () => {
    const [first, second] = (await db.select().from(viewers).orderBy(asc(viewers.position))).map((viewer) => viewer.id);
    await writeManualAudience(db, listed, [second!]);
    const { get, post } = await app();
    const ids = async (path: string) => (await questions(await get(path))).questions.map((card) => `${card.id} ${card.played}`);
    expect(first).toBeDefined();
    // Nobody labelled the finished title, so both are asked
    expect(await ids('alex/questions?list=library')).toEqual([`${finished} true`]);
    expect(await ids('sam/questions?list=library')).toEqual([`${finished} true`, `${listed} false`]);
    expect(await ids(`sam/questions?list=library&held=${finished}`)).toEqual([`${listed} false`]);
    await post('sam', answer(listed, 'interested'));
    expect(await ids('sam/questions?list=library')).toEqual([`${finished} true`]);
  });

  it('stores an answer once, changes it, and takes it back', async () => {
    const { post } = await app();
    const reply = await post('alex', answer(film, 'liked', 1000));
    expect(await reply.json()).toEqual({ answered: 1 });
    await post('alex', answer(film, 'favourite', 2000));
    expect(await stored()).toEqual([`${film} 1 favourite 2000`]);
    await post('alex', answer(film, 'liked', 3000));
    expect(await stored()).toEqual([`${film} 1 liked 3000`]);
    expect(await (await post('alex', answer(film, null, 4000))).json()).toEqual({ answered: 0 });
    expect(await stored()).toEqual([]);
  });

  it('keeps the newer answer when an older one arrives late', async () => {
    const { post } = await app();
    await post('alex', answer(film, 'liked', 2000));
    await post('alex', answer(film, 'disliked', 1000));
    await post('alex', answer(film, null, 1500));
    expect(await stored()).toEqual([`${film} 1 liked 2000`]);
  });

  it('does not bring back an answer that was undone while it was on its way', async () => {
    const { post } = await app();
    await post('alex', answer(film, 'liked', 1000));
    await post('alex', answer(film, null, 2000));
    await post('alex', answer(film, 'liked', 1000));
    expect(await stored()).toEqual([]);
    await post('alex', answer(film, 'disliked', 3000));
    expect(await stored()).toEqual([`${film} 1 disliked 3000`]);
  });

  it('does not take the word of a clock that runs ahead', async () => {
    const { post } = await app();
    await post('alex', answer(film, 'liked', Date.now() + 3_600_000));
    await post('alex', answer(film, 'disliked'));
    expect((await stored())[0]).toContain('disliked');
  });

  it('stores one row each when both viewers answer one title at once', async () => {
    const { post } = await app();
    await Promise.all([post('alex', answer(film, 'liked', 1000)), post('sam', answer(film, 'disliked', 1000))]);
    expect(await stored()).toEqual([`${film} 1 liked 1000`, `${film} 2 disliked 1000`]);
  });

  it('rejects an invalid answer, viewer or title, and writes nothing', async () => {
    const { post } = await app();
    const invalid: [string, unknown][] = [
      ['alex', answer(film, 'adored')],
      ['alex', answer('tt0000000', 'liked')],
      ['alex', answer('nothing', 'liked')],
      ['alex', { title: film, opinion: 'liked' }],
      ['alex', 'not json'],
    ];
    for (const [slug, body] of invalid) expect((await post(slug, body)).status).toBe(400);
    expect((await post('nobody', answer(film, 'liked'))).status).toBe(404);
    expect(await stored()).toEqual([]);
  });

  it('lists the answers of the viewer alone, the latest first', async () => {
    const { get, post } = await app();
    await post('alex', answer(film, 'skip', 1000));
    await post('alex', answer(finished, 'favourite', 2000));
    await post('sam', answer(series, 'liked', 3000));
    const list = (await (await get('alex/answers')).json()) as Card[];
    expect(list.map((card) => `${card.id} ${card.opinion} ${card.played}`)).toEqual([`${finished} favourite true`, `${film} skip false`]);
  });
});

describe('the answers from before the present levels', () => {
  const again = (title: string, opinion: string | null, at: number, earlier?: string) => ({ title, opinion, at, everyLevel: true, earlier });
  const waiting = async (get: (path: string) => Promise<Response> | Response, held = '') => {
    const { questions: found, left } = await questions(await get(`alex/questions?list=again&held=${held}`));
    return [...found.map((card) => `${card.id} ${card.earlier}`), `${left} more`];
  };
  const old = (titleId: string, opinion: 'liked' | 'disliked' | 'favourite', ms = 1000, viewerId = 1) =>
    db.insert(titleOpinions).values({ titleId, viewerId, opinion, createdAt: new Date(ms), updatedAt: new Date(ms) });
  const rebuilds = () => db.$count(jobRequests, eq(jobRequests.jobName, 'rebuild'));

  it('are asked again where they were liked, each viewer’s own, and none given since', async () => {
    const { get, post } = await app();
    await old(film, 'liked', 2000);
    await old(series, 'liked', 1000);
    await old(finished, 'disliked');
    await old(finished, 'liked', 1000, 2);
    await post('alex', again(listed, 'liked', 5000));
    expect(await waiting(get)).toEqual([`${film} liked`, `${series} liked`, '0 more']);
    expect(await waiting(get, film)).toEqual([`${series} liked`, '0 more']);
  });

  it('do not come back once kept, which changes neither the answer, its date nor the rows', async () => {
    const { get, post } = await app();
    await old(film, 'liked');
    expect(await (await post('alex', again(film, 'liked', 9000))).json()).toEqual({ answered: 1 });
    expect(await stored()).toEqual([`${film} 1 liked 1000`]);
    expect(await waiting(get)).toEqual(['0 more']);
    expect(await rebuilds()).toBe(0);
    // Never asked as if it had no answer either
    expect((await questions(await get('alex/questions?list=discover'))).questions.map(({ id }) => id)).toEqual([series]);
  });

  it('keep their date when refined, and are rebuilt from', async () => {
    const { get, post } = await app();
    await old(film, 'liked');
    await post('alex', again(film, 'loved', 9000));
    expect(await stored()).toEqual([`${film} 1 loved 1000`]);
    expect(await waiting(get)).toEqual(['0 more']);
    expect(await rebuilds()).toBe(1);
    // A later change of mind is an answer of its own day, and an older one still changes nothing
    await post('alex', again(film, 'fine', 8000));
    expect(await stored()).toEqual([`${film} 1 loved 1000`]);
    await post('alex', again(film, 'fine', 10_000));
    expect(await stored()).toEqual([`${film} 1 fine 10000`]);
  });

  it.each(['liked', 'loved'])('come back as they were when an answer of %s is undone', async (opinion) => {
    const { get, post } = await app();
    await old(film, 'liked');
    await post('alex', again(film, opinion, 9000));
    await post('alex', again(film, null, 9500, 'liked'));
    // A request that was still on its way
    await post('alex', again(film, opinion, 9000));
    expect(await stored()).toEqual([`${film} 1 liked 1000`]);
    expect(await waiting(get)).toEqual([`${film} liked`, '0 more']);
    await post('alex', again(film, 'favourite', 9900));
    expect(await stored()).toEqual([`${film} 1 favourite 1000`]);
    expect(await waiting(get)).toEqual(['0 more']);
  });

  it('are not touched by the undoing of an answer that a later one replaced', async () => {
    const { post } = await app();
    await old(film, 'liked');
    await post('alex', again(film, 'loved', 9000));
    await post('alex', again(film, null, 8000, 'liked'));
    expect(await stored()).toEqual([`${film} 1 loved 1000`]);
  });

  it('stay as last answered when the look is undone after a new answer, which has a date of its own', async () => {
    const { post } = await app();
    await old(film, 'liked');
    await post('alex', again(film, 'loved', 9000));
    await post('alex', again(film, 'fine', 9500));
    await post('alex', again(film, null, 9900, 'liked'));
    expect(await stored()).toEqual([`${film} 1 fine 9500`]);
  });

  it('count an answer that a page from before the levels sent late as one of them', async () => {
    const { get, post } = await app();
    await post('alex', answer(film, 'liked', 1000));
    expect(await waiting(get)).toEqual([`${film} liked`, '0 more']);
  });

  it('start with those that shape the present rows most', async () => {
    const { get } = await app();
    await old(film, 'liked', 3000);
    await old(series, 'liked', 2000);
    // The one title in the rows is closest to the series
    await db.update(titleEmbeddings).set({
      embedding: Array.from({ length: currentModel.dimension }, (_, at) => (at === 1 ? 1 : at === 0 ? 0.1 : 0)),
    }).where(eq(titleEmbeddings.titleId, listed));
    const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
    await db.insert(recommendationItems).values({ runId: run!.id, rowId: 'for-alex-movie', rank: 1, titleId: listed, score: 1, reason: 'Synthetic' });
    expect(await waiting(get)).toEqual([`${series} liked`, `${film} liked`, '0 more']);
  });
});

describe('title_opinions', () => {
  it('holds no look before the answer', async () => {
    const given = { titleId: film, viewerId: 1, opinion: 'liked' as const, updatedAt: new Date(2000) };
    await expect(db.insert(titleOpinions).values({ ...given, confirmedAt: new Date(1000) })).rejects.toThrow();
    await db.insert(titleOpinions).values({ ...given, confirmedAt: new Date(2000) });
  });

  const row = { titleId: film, viewerId: 1, opinion: 'liked' as const };

  it('holds one row per title and viewer, each pointing at both', async () => {
    await db.insert(titleOpinions).values(row);
    await expect(db.insert(titleOpinions).values(row)).rejects.toThrow();
    await expect(db.insert(titleOpinions).values({ ...row, titleId: 'tt0000000' })).rejects.toThrow();
    await expect(db.insert(titleOpinions).values({ ...row, viewerId: 99 })).rejects.toThrow();
  });
});

describe('a title marked as watched by hand, on Rate', () => {
  let syncs = 0;
  /** A snapshot of a mark, or of its undoing, each found a minute after the one before. */
  const mark = (titleId: string, timesWatched = 1) =>
    db.insert(librarySnapshots).values({
      capturedAt: new Date(Date.now() + ++syncs * 60_000),
      titleId, name: titleId, stremioType: titleId === series ? 'series' : 'movie', removed: true, temp: true, mtime: new Date(),
      lastWatched: new Date(), timeWatched: 0, timeOffset: 0, duration: 0, overallTimeWatched: 0, timesWatched, flaggedWatched: 0,
    });
  const ids = async (get: Awaited<ReturnType<typeof app>>['get'], path: string) =>
    (await questions(await get(path))).questions.map((card) => card.id);

  it('leads Discover and closes the library list, for every viewer while nobody has said who watched', async () => {
    const { get } = await app();
    await mark(series);
    await mark(listed);
    for (const list of ['discover', 'library']) {
      for (const slug of ['alex', 'sam']) {
        const found = (await questions(await get(`${slug}/questions?list=${list}`))).questions;
        // The latest mark first where the page opens, and last in the other list, so that they do not open alike
        expect(list === 'discover' ? found.slice(0, 2) : found.slice(-2).toReversed()).toMatchObject([
          { id: listed, marked: true, played: true },
          { id: series, marked: true, played: true },
        ]);
        expect(found.filter((card) => card.marked)).toHaveLength(2);
        expect(new Set(found.map((card) => card.id)).size).toBe(found.length);
      }
      expect(await ids(get, `sam/questions?list=${list}&held=${listed},${series}`)).not.toEqual(expect.arrayContaining([series]));
    }
  });

  it('goes once answered or skipped, and with the audience or the mark', async () => {
    const { get, post } = await app();
    const first = (await db.select().from(viewers).orderBy(asc(viewers.position))).map((viewer) => viewer.id)[0]!;
    await mark(series);
    await mark(listed);
    await post('sam', answer(series, 'skip'));
    await post('sam', answer(listed, 'loved'));
    for (const list of ['discover', 'library']) {
      expect((await questions(await get(`sam/questions?list=${list}`))).questions.filter((card) => card.marked)).toEqual([]);
    }
    await writeManualAudience(db, series, [first]);
    await mark(listed, 0);
    expect((await questions(await get('alex/questions?list=library'))).questions.filter((card) => card.marked).map((card) => card.id))
      .toEqual([series]);
    await writeManualAudience(db, series, [(await db.select().from(viewers).orderBy(asc(viewers.position)))[1]!.id]);
    expect((await questions(await get('alex/questions?list=library'))).questions.filter((card) => card.marked)).toEqual([]);
  });

  it('is first though the viewer had said they would watch it', async () => {
    const { get, post } = await app();
    await post('sam', answer(listed, 'interested'));
    await mark(listed);
    expect((await ids(get, 'sam/questions?list=discover'))[0]).toBe(listed);
  });
});

// SPEC §5.4: what somebody else watched, a viewer may not have seen
describe('a title somebody else watched, on Rate', () => {
  const kim = { slug: 'kim', name: 'Kim' };
  const id = async (slug: string) => (await db.select().from(viewers)).find((viewer) => viewer.slug === slug)!.id;
  const card = async (get: Awaited<ReturnType<typeof app>>['get'], path: string, title: string) => {
    const reply = await (await get(path)).json() as Card[] | { questions: Card[] };
    return (Array.isArray(reply) ? reply : reply.questions).find((one) => one.id === title);
  };
  /** The card in the search and in the viewer's answers, after a skip that puts it there. */
  const shown = async ({ get }: Awaited<ReturnType<typeof app>>, slug: string) => ({
    search: (await card(get, `${slug}/search?q=Third`, finished))!,
    answers: await card(get, `${slug}/answers`, finished),
  });

  it.each([[[alex, sam]], [[alex, sam, kim]]])('offers every answer to who did not watch, in a household of %j', async (household) => {
    const hono = await app(household);
    await writeManualAudience(db, finished, [await id('sam')]);
    for (const { slug } of household) {
      const { seen, watchedBy, played, note } = (await shown(hono, slug)).search;
      expect({ seen, watchedBy, played }).toEqual(
        slug === 'sam' ? { seen: true, watchedBy: undefined, played: true } : { seen: false, watchedBy: ['Sam'], played: true },
      );
      expect(note).toBe(slug === 'sam' ? 'Seen, so it is not recommended.' : 'Played on this account, so it is recommended to you only if you’d watch it.');
    }
    await hono.post('alex', answer(finished, 'interested'));
    expect((await shown(hono, 'alex')).answers).toMatchObject({ seen: false, watchedBy: ['Sam'], opinion: 'interested' });
    // A card opened from the list of answers says what the title's own page does
    const wished = await shown(hono, 'alex');
    expect(wished.answers!.note).toBe(wished.search.note);
    expect(wished.answers!.note).toEqual(expect.any(String));
    // The library list leaves it to whoever watched it
    expect(await card(hono.get, 'alex/questions?list=library', finished)).toBeUndefined();
    expect(await card(hono.get, 'sam/questions?list=library', finished)).toMatchObject({ seen: true });
  });

  it('offers every answer while nobody has said who watched', async () => {
    const hono = await app();
    for (const { slug } of [alex, sam]) {
      expect((await shown(hono, slug)).search).toMatchObject({ played: true, seen: false, watchedBy: [] });
      expect(await card(hono.get, `${slug}/questions?list=library`, finished)).toMatchObject({ seen: false, watchedBy: [] });
    }
  });

  it('says why a wish from before the play does not count until somebody says who watched', async () => {
    const hono = await app();
    await db.insert(titleOpinions).values({
      titleId: finished, viewerId: await id('alex'), opinion: 'interested', createdAt: new Date(1000), updatedAt: new Date(1000), confirmedAt: new Date(1000),
    });
    expect((await shown(hono, 'alex')).search.note).toContain('until somebody says who watched');
    await writeManualAudience(db, finished, [await id('sam')]);
    expect((await shown(hono, 'alex')).search.note ?? '').not.toContain('watch');
  });

  it('does not take a viewer’s own rating for a sight of it, and does take their mark', async () => {
    const hono = await app();
    await writeManualAudience(db, finished, [await id('sam')]);
    await hono.post('alex', { ...answer(finished, 'loved'), everyLevel: true });
    expect((await shown(hono, 'alex')).answers).toMatchObject({ seen: false });
    await db.delete(titleOpinions);
    await db.insert(externalWatches).values({ titleId: finished, viewerId: await id('alex') });
    expect((await shown(hono, 'alex')).search).toMatchObject({ seen: true });
  });

  it('takes what was played to be the only viewer’s', async () => {
    const hono = await app([alex]);
    expect((await shown(hono, 'alex')).search).toMatchObject({ played: true, seen: true, note: 'Seen, so it is not recommended.' });
    expect((await shown(hono, 'alex')).search.watchedBy).toBeUndefined();
  });

  describe('rated as seen by somebody outside the audience', () => {
    const again = async (get: Awaited<ReturnType<typeof app>>['get']) => (await questions(await get('alex/questions?list=again'))).questions;
    const old = async (opinion: 'favourite' | 'liked' | 'disliked') =>
      db.insert(titleOpinions).values({
        titleId: finished, viewerId: await id('alex'), opinion, createdAt: new Date(1000), updatedAt: new Date(1000), confirmedAt: new Date(1000),
      });
    const look = (opinion: string | null, at: number, earlier?: string) => ({ title: finished, opinion, at, everyLevel: true, earlier });

    it.each(['favourite', 'liked', 'disliked'] as const)('is asked about once, and stays until then: %s', async (opinion) => {
      const hono = await app();
      await writeManualAudience(db, finished, [await id('sam')]);
      await old(opinion);
      expect(await again(hono.get)).toMatchObject([{ id: finished, seen: false, earlier: opinion, watchedBy: ['Sam'] }]);
      expect(await again(hono.get)).toHaveLength(1);
      // Every answer is on offer wherever it is met, and it is not said to be seen
      const { search, answers } = await shown(hono, 'alex');
      expect(search).toMatchObject({ seen: false, opinion, note: expect.stringContaining('only if you’d watch it') });
      expect(answers).toMatchObject({ seen: false, opinion });
      expect(await stored()).toEqual([`${finished} ${await id('alex')} ${opinion} 1000`]);
      await hono.post('alex', look(opinion, 9000, opinion));
      expect(await again(hono.get)).toEqual([]);
      expect(await stored()).toEqual([`${finished} ${await id('alex')} ${opinion} 1000`]);
      expect(await db.$count(jobRequests)).toBe(0);
    });

    it('is mended by any answer, and an undo brings it back', async () => {
      const hono = await app();
      await writeManualAudience(db, finished, [await id('sam')]);
      await old('liked');
      await hono.post('alex', look('not_interested', 9000, 'liked'));
      expect(await again(hono.get)).toEqual([]);
      await hono.post('alex', look(null, 9500, 'liked'));
      expect(await stored()).toEqual([`${finished} ${await id('alex')} liked 1000`]);
      expect(await again(hono.get)).toHaveLength(1);
    });

    it('is not asked about when given with every answer on offer, nor with no audience or a mark', async () => {
      const hono = await app();
      await old('liked');
      expect(await again(hono.get)).toEqual([]);
      await db.delete(titleOpinions);
      await writeManualAudience(db, finished, [await id('sam')]);
      const at = Date.now();
      await hono.post('alex', look('loved', at));
      expect(await again(hono.get)).toEqual([]);
      // Its undo still takes it back
      await hono.post('alex', look(null, at + 5));
      expect(await stored()).toEqual([]);
      await old('liked');
      await db.insert(externalWatches).values({ titleId: finished, viewerId: await id('alex') });
      expect(await again(hono.get)).toEqual([]);
    });

    it('is asked about where a page from before gave it, and not with one viewer', async () => {
      const hono = await app();
      await writeManualAudience(db, finished, [await id('sam')]);
      await hono.post('alex', answer(finished, 'loved', Date.now()));
      expect(await again(hono.get)).toMatchObject([{ id: finished, earlier: 'loved' }]);
      const alone = await app([alex]);
      expect(await again(alone.get)).toEqual([]);
    });
  });
});

// SPEC §8.3: what a card offers is not said by the viewer's own rating
describe('a rating given by mistake, on Rate', () => {
  const kim = { slug: 'kim', name: 'Kim' };
  const households = [[[alex]], [[alex, sam]], [[alex, sam, kim]]];
  const id = async (slug: string) => (await db.select().from(viewers)).find((viewer) => viewer.slug === slug)!.id;
  type Reply = Card[] | { questions: Card[] } | { card: Card };
  const card = async ({ get }: Awaited<ReturnType<typeof app>>, path: string, title: string) => {
    const reply = (await (await get(path)).json()) as Reply;
    return 'card' in reply ? reply.card : (Array.isArray(reply) ? reply : reply.questions).find((one) => one.id === title);
  };
  /** A _Liked it_ from before the present levels, which stands in every place a card is met. */
  const rated = async (titleId: string) =>
    db.insert(titleOpinions).values({
      titleId, viewerId: await id('alex'), opinion: 'liked', createdAt: new Date(1000), updatedAt: new Date(1000),
    });
  const everywhere = async (hono: Awaited<ReturnType<typeof app>>, titleId: string, query: string) =>
    Promise.all(
      [`alex/search?q=${query}`, 'alex/answers', 'alex/questions?list=again', `alex/title/${titleId}`].map(
        async (path) => (await card(hono, path, titleId))?.seen,
      ),
    );
  const look = () =>
    db.insert(librarySnapshots).values({
      titleId: series, name: series, stremioType: 'movie', removed: false, temp: false, mtime: new Date(), lastWatched: new Date(),
      timesWatched: 0, flaggedWatched: 0, timeWatched: 60_000, overallTimeWatched: 60_000, timeOffset: 60_000, duration: 6_000_000,
    });

  it.each(households)('offers every answer to what nothing else says was seen, in a household of %j', async (household) => {
    const hono = await app(household);
    await look();
    await writeManualAudience(db, series, [await id('alex')]);
    // Outside the library, never played, and only looked at
    for (const [titleId, query] of [[film, 'First'], [listed, 'Fourth'], [series, 'Second']] as const) {
      await rated(titleId);
      expect(await everywhere(hono, titleId, query)).toEqual([false, false, false, false]);
    }
  });

  it.each(households.slice(1))('offers the seen answers alone to who watched it or marked it, in a household of %j', async (household) => {
    const hono = await app(household);
    await writeManualAudience(db, finished, [await id('alex')]);
    await db.insert(externalWatches).values({ titleId: film, viewerId: await id('alex') });
    for (const [titleId, query] of [[finished, 'Third'], [film, 'First']] as const) {
      expect((await card(hono, `alex/title/${titleId}`, titleId))!.seen).toBe(true);
      await rated(titleId);
      expect(await everywhere(hono, titleId, query)).toEqual([true, true, true, true]);
    }
  });

  it('keeps what was played the only viewer’s, rated or not', async () => {
    const hono = await app([alex]);
    expect((await card(hono, `alex/title/${finished}`, finished))!.seen).toBe(true);
    await rated(finished);
    expect(await everywhere(hono, finished, 'Third')).toEqual([true, true, true, true]);
  });

  it('turns a rating into a wish with one answer', async () => {
    const hono = await app();
    await hono.post('alex', { ...answer(film, 'disliked'), everyLevel: true });
    for (const path of ['alex/search?q=First', 'alex/answers', `alex/title/${film}`]) {
      expect(await card(hono, path, film)).toMatchObject({ seen: false, opinion: 'disliked' });
    }
    await hono.post('alex', { ...answer(film, 'interested', Date.now() + 1), everyLevel: true });
    expect(await card(hono, `alex/title/${film}`, film)).toMatchObject({ seen: false, opinion: 'interested' });
  });

  it.each(households.slice(1))('offers every answer once they did not watch it, and gives it back with the undo, in %j', async (household) => {
    const hono = await app(household);
    await writeManualAudience(db, finished, [await id('alex'), await id('sam')]);
    await rated(finished);
    const post = (path: string, body: unknown) => hono.post(`alex/${path}`, body);
    expect((await post('not-watched', { title: finished })).status).toBe(200);
    expect(await card(hono, `alex/title/${finished}`, finished)).toMatchObject({ seen: false, watchedBy: ['Sam'] });
    expect((await post('not-watched/undo', { title: finished })).status).toBe(204);
    expect(await card(hono, `alex/title/${finished}`, finished)).toMatchObject({ seen: true, opinion: 'liked' });
  });
});

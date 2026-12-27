import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { writeManualAudience } from '../db/audiences.js';
import {
  currentModel,
  embeddingModels,
  genres,
  imdbRatings,
  jobRequests,
  librarySnapshots,
  recommendationItems,
  recommendationRuns,
  titleEmbeddings,
  titleGenres,
  titleOpinions,
  titles,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';

const db = useTestDb();

const token = 'c'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const [film, series, finished, listed] = ['tt9900001', 'tt9900002', 'tt9900003', 'tt9900004'] as const;

async function app(configured = [alex, sam]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB' });
  await ensureViewers(config);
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

type Card = { id: string; name: string; type: string; year?: string; genres: string[]; poster: string; played: boolean; opinion?: string; earlier?: string; marked?: boolean };
const questions = async (response: Response) => (await response.json()) as { answered: number; questions: Card[]; left?: number };
const stored = async () =>
  (await db.select().from(titleOpinions).orderBy(asc(titleOpinions.titleId), asc(titleOpinions.viewerId))).map(
    (row) => `${row.titleId} ${row.viewerId} ${row.opinion} ${row.updatedAt.getTime()}`,
  );
const answer = (title: string, opinion: string | null, at = Date.now()) => ({ title, opinion, at });

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers({ viewers: [alex, sam] });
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
      played: false,
    });
    expect((await get('alex/questions?list=nothing')).status).toBe(400);
  });

  it('asks about the library titles of the viewer, the finished first, leaving out held and answered ones', async () => {
    const [first, second] = (await db.select().from(viewers).orderBy(asc(viewers.position))).map((viewer) => viewer.id);
    await writeManualAudience(listed, [second!]);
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
  const rebuilds = () => db.$count(jobRequests);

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

  it('comes before every other question of both lists, for every viewer while nobody has said who watched', async () => {
    const { get } = await app();
    await mark(series);
    await mark(listed);
    for (const list of ['discover', 'library']) {
      for (const slug of ['alex', 'sam']) {
        const found = (await questions(await get(`${slug}/questions?list=${list}`))).questions;
        // The latest mark first
        expect(found.slice(0, 2)).toMatchObject([
          { id: listed, marked: true, played: true },
          { id: series, marked: true, played: true },
        ]);
        expect(found.slice(2).some((card) => card.marked)).toBe(false);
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
    await writeManualAudience(series, [first]);
    await mark(listed, 0);
    expect((await questions(await get('alex/questions?list=library'))).questions.filter((card) => card.marked).map((card) => card.id))
      .toEqual([series]);
    await writeManualAudience(series, [(await db.select().from(viewers).orderBy(asc(viewers.position)))[1]!.id]);
    expect((await questions(await get('alex/questions?list=library'))).questions.filter((card) => card.marked)).toEqual([]);
  });

  it('is first though the viewer had said they would watch it', async () => {
    const { get, post } = await app();
    await post('sam', answer(listed, 'interested'));
    await mark(listed);
    expect((await ids(get, 'sam/questions?list=discover'))[0]).toBe(listed);
  });
});

import { asc } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import { writeManualAudience, writeProposedAudience } from '../db/audiences.js';
import {
  currentModel,
  embeddingModels,
  genres,
  imdbRatings,
  librarySnapshots,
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
  const hono = createApp({ token, config });
  const base = `/${token}/admin/rate`;
  return {
    get: (path: string) => hono.request(`${base}/${path}`),
    index: () => hono.request(`/${token}/admin/`),
    post: (slug: string, body: unknown) =>
      hono.request(`${base}/${slug}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    raw: (path: string) => hono.request(path),
  };
}

type Card = { id: string; name: string; type: string; year?: string; genres: string[]; poster: string; played: boolean; opinion?: string };
const questions = async (response: Response) => (await response.json()) as { answered: number; questions: Card[] };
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
  it('gives each viewer a page that names them and holds neither the token nor another viewer', async () => {
    const { get, index } = await app();
    for (const { slug, name } of [alex, sam]) {
      const response = await get(slug);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
      const html = await response.text();
      expect(html).toContain(`<h1>${name}&#39;s answers</h1>`);
      expect(html).not.toContain(slug === 'alex' ? 'Sam' : 'Alex');
      expect(html).not.toContain(token);
      expect(html).toContain('not endorsed, certified, or otherwise approved by TMDB');
      expect(html).toContain('Information courtesy of IMDb');
      expect(html).toContain('First \\u003cFilm>');
    }
    expect(await (await index()).text()).toContain('href="rate/alex"');
  });

  it('is not found for an unknown or inactive viewer, or a wrong token', async () => {
    const { get, raw } = await app([alex]);
    expect((await get('alex')).status).toBe(200);
    for (const path of ['sam', 'nobody', 'sam/answers', 'sam/questions?list=discover']) {
      expect((await get(path)).status).toBe(404);
    }
    expect((await raw(`/${'d'.repeat(64)}/admin/rate/alex`)).status).toBe(404);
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

  it('asks every viewer about a title whose audience is only a guess', async () => {
    const [first] = (await db.select().from(viewers).orderBy(asc(viewers.position))).map((viewer) => viewer.id);
    await writeProposedAudience(finished, [first!], 'guess', 0.4);
    await writeProposedAudience(listed, [first!], 'auto', 0.9);
    const { get } = await app();
    const ids = async (path: string) => (await questions(await get(path))).questions.map((card) => card.id);
    expect(await ids('alex/questions?list=library')).toEqual([finished, listed]);
    expect(await ids('sam/questions?list=library')).toEqual([finished]);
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
      ['alex', answer(film, 'loved')],
      ['alex', answer('tt0000000', 'liked')],
      ['alex', answer('nothing', 'liked')],
      ['alex', { title: film, opinion: 'liked' }],
      ['alex', 'not json'],
      ['nobody', answer(film, 'liked')],
    ];
    for (const [slug, body] of invalid) expect((await post(slug, body)).status).toBe(400);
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

describe('title_opinions', () => {
  const row = { titleId: film, viewerId: 1, opinion: 'liked' as const };

  it('holds one row per title and viewer, each pointing at both', async () => {
    await db.insert(titleOpinions).values(row);
    await expect(db.insert(titleOpinions).values(row)).rejects.toThrow();
    await expect(db.insert(titleOpinions).values({ ...row, titleId: 'tt0000000' })).rejects.toThrow();
    await expect(db.insert(titleOpinions).values({ ...row, viewerId: 99 })).rejects.toThrow();
  });
});

import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { externalWatches, genres, imdbRatings, librarySnapshots, people, seriesEpisodes, titleGenres, titleOpinions, titlePeople, titles, viewers } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import type { rateTitleSchema } from './schema/rate.js';
import type { titleSummarySchema } from './schema/title.js';

const db = useTestDb();

const token = 'd'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const [film, series, bare, bareSeries] = ['tt9900001', 'tt9900002', 'tt9900003', 'tt9900004'] as const;

type Reply = z.infer<typeof titleSummarySchema> & z.infer<typeof rateTitleSchema>;

async function app(configured = [alex, sam]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB' });
  await ensureViewers(db, config);
  const hono = signedInApp({ token, config });
  return async (path: string) => {
    const response = await hono.request(path);
    const body = response.status === 200 ? await response.json() : undefined;
    return { status: response.status, body: body as Reply };
  };
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await db.insert(titles).values([
    { imdbId: film, name: 'First Film', type: 'movie', releaseDate: '2001-02-03', runtime: 156 },
    { imdbId: series, name: 'Second Series', type: 'series', runtime: 45 },
    { imdbId: bare, name: 'Bare Film', type: 'movie' },
    { imdbId: bareSeries, name: 'Bare Series', type: 'series', runtime: 30 },
  ]);
  await db.insert(genres).values(['Adventure', 'Comedy', 'Drama', 'Western'].map((name, i) => ({ id: i + 1, name })));
  await db.insert(titleGenres).values([1, 2, 3, 4].map((genreId) => ({ titleId: film, genreId })));
  await db.insert(imdbRatings).values([
    { imdbId: film, averageRating: 8.2, voteCount: 640_000 },
    { imdbId: series, averageRating: 7.1, voteCount: 900 },
  ]);
  await db.insert(people).values(
    ['Zed Director', 'Ada Creator', 'Cast Four', 'Cast One', 'Cast Three', 'Cast Two'].map((name, i) => ({ id: i + 1, name })),
  );
  // Billed in another order than they are stored or named
  const cast = (titleId: string) =>
    [
      [3, 7],
      [4, 0],
      [5, 4],
      [6, 2],
    ].map(([personId, billingOrder]) => ({ titleId, personId: personId!, role: 'cast' as const, billingOrder: billingOrder! }));
  await db.insert(titlePeople).values([
    ...cast(film),
    ...cast(series),
    { titleId: film, personId: 1, role: 'director' },
    { titleId: film, personId: 2, role: 'creator' },
    { titleId: series, personId: 2, role: 'creator' },
  ]);
  // Two seasons and a special
  await db.insert(seriesEpisodes).values(
    [
      [0, 1],
      [1, 1],
      [1, 2],
      [2, 1],
    ].map(([seasonNumber, episodeNumber]) => ({ titleId: series, seasonNumber: seasonNumber!, episodeNumber: episodeNumber! })),
  );
});

const named = (...names: string[]) => names.map((name) => ({ name }));
const cast = named('Cast One', 'Cast Two', 'Cast Three');

/** The series is in the household's library, as a look at it leaves it. */
const inLibrary = () =>
  db.insert(librarySnapshots).values({
    titleId: series, name: 'Second Series', stremioType: 'series', removed: false, temp: false, mtime: new Date(), timeWatched: 0,
    timeOffset: 0, duration: 0, overallTimeWatched: 0, timesWatched: 0, flaggedWatched: 0, capturedAt: new Date(),
  });

describe('the facts of a title', () => {
  it('are those stored: the director and length of a film, the creator and seasons of a series', async () => {
    await inLibrary();
    const get = await app();
    expect((await get(`/api/title/${film}`)).body).toEqual({
      id: film,
      name: 'First Film',
      type: 'movie',
      year: '2001',
      genres: ['Adventure', 'Comedy', 'Drama', 'Western'],
      poster: `https://images.metahub.space/poster/medium/${film}/img`,
      art: `https://images.metahub.space/background/small/${film}/img`,
      facts: { rating: 8.2, votes: 640_000, runtime: 156, makers: named('Zed Director'), cast },
    });
    expect((await get(`/api/title/${series}`)).body.facts).toEqual({ rating: 7.1, votes: 900, seasons: 2, makers: named('Ada Creator'), cast });
  });

  // The catalogue holds episodes of what is in somebody's library: a count would tell which series another has
  it('count no seasons of a series that is not in the household’s own library', async () => {
    const get = await app();
    expect((await get(`/api/title/${series}`)).body.facts).toEqual({ rating: 7.1, votes: 900, makers: named('Ada Creator'), cast });
  });

  it('give each person’s id on IMDb where one is known', async () => {
    await db.update(people).set({ imdbId: 'nm0000001', factsFetchedAt: new Date() }).where(eq(people.id, 1));
    const get = await app();
    expect((await get(`/api/title/${film}`)).body.facts).toMatchObject({ makers: [{ name: 'Zed Director', imdbId: 'nm0000001' }], cast });
  });

  it('leave out what a title lacks', async () => {
    const get = await app();
    for (const id of [bare, bareSeries]) expect((await get(`/api/title/${id}`)).body.facts).toEqual({ makers: [], cast: [] });
  });

  it('are not found for a title the catalogue lacks', async () => {
    const get = await app();
    for (const path of ['/api/title/tt1', '/api/title/nothing', '/api/rate/alex/title/tt1']) {
      expect((await get(path)).status).toBe(404);
    }
  });
});

describe('one title’s card', () => {
  it.each([
    ['one viewer', [alex]],
    ['two viewers', [alex, sam]],
  ])('holds the viewer’s own answer and why it is not recommended, with %s', async (_, configured) => {
    const get = await app(configured);
    const stored = await db.select().from(viewers);
    const id = (slug: string) => stored.find((one) => one.slug === slug)!.id;
    await db.insert(titleOpinions).values(
      configured.map(({ slug }, i) => ({ titleId: film, viewerId: id(slug), opinion: (['loved', 'not_interested'] as const)[i]! })),
    );
    const { body } = await get(`/api/rate/alex/title/${film}`);
    expect(body.now).toEqual(expect.any(Number));
    // Their own rating says they saw it, and leaves every answer on offer (SPEC §8.3)
    expect(body.card).toMatchObject({ id: film, opinion: 'loved', seen: false, note: 'Seen, so it is not recommended.' });
    expect(body.card.facts.cast).toEqual(cast);
    if (configured.length > 1) {
      expect((await get(`/api/rate/sam/title/${film}`)).body.card).toMatchObject({ opinion: 'not_interested', seen: false });
    }
  });

  // SPEC §6.1: such a title may be in For Us, and its reason has to show
  it.each(['marked as seen', 'only rated'])('does not say that a title one loves and the other would see is not recommended, %s', async (state) => {
    const get = await app();
    const [first, second] = await db.select().from(viewers).orderBy(viewers.position);
    if (state === 'marked as seen') await db.insert(externalWatches).values({ titleId: film, viewerId: first!.id });
    await db.insert(titleOpinions).values([
      { titleId: film, viewerId: first!.id, opinion: 'loved' },
      { titleId: film, viewerId: second!.id, opinion: 'interested' },
    ]);
    const note = async (slug: string) => (await get(`/api/rate/${slug}/title/${film}`)).body.card.note;
    expect([await note('alex'), await note('sam')]).toEqual([undefined, undefined]);
    await db.update(titleOpinions).set({ opinion: 'liked' }).where(eq(titleOpinions.viewerId, first!.id));
    expect(await note('alex')).toBe('Seen, so it is not recommended.');
  });
});

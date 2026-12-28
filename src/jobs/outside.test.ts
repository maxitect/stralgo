import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { insertMark } from '../db/stremio-marks.js';
import { insertLike } from '../db/stremio-likes.js';
import { activeViewers } from '../db/labels.js';
import { writeOpinion } from '../db/opinions.js';
import { addSource } from '../db/outside.js';
import {
  externalWatches,
  jobRequests,
  outsideItems,
  outsideMarks,
  outsidePlays,
  outsideRatings,
  outsideSources,
  titleOpinions,
  titles,
  titleSources,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { findSchema, externalIdsSchema, movieSchema } from '../sources/tmdb.js';
import { planMarks } from './mark-watched.js';
import { outside } from './outside.js';
import { householdWishes } from './replace.js';
import { planLikes } from './send-likes.js';

const db = useTestDb();

const fixture = (name: string): unknown => JSON.parse(readFileSync(`fixtures/tmdb/${name}.json`, 'utf8'));
const movie = movieSchema.parse(fixture('movie-116149'));
const NEW = 'tt1109624';
const HELD = 'tt9900001';
const UNKNOWN = 'tt9900009';

const found = (ids: number[]) =>
  findSchema.parse({ movie_results: ids.map((id) => ({ id })), tv_results: [], tv_episode_results: [] });
const client = () => ({
  findByImdbId: vi.fn(async (imdbId: string) => found(imdbId === NEW ? [movie.id] : [])),
  fetchExternalIds: vi.fn(async () => externalIdsSchema.parse({ id: movie.id, imdb_id: NEW })),
  fetchMovie: vi.fn(async () => movie),
  fetchSeries: vi.fn(),
  fetchSeasonList: vi.fn(),
  fetchSeasons: vi.fn(),
  fetchSeriesMeta: vi.fn(),
  searchMovies: vi.fn(),
  searchSeries: vi.fn(),
  searchPersons: vi.fn(),
});

const day = (n: number) => new Date(Date.UTC(2025, 0, n));
let alex: number;
let output: string[];

beforeEach(async () => {
  output = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void output.push(args.join(' ')));
  }
  const config = join(await mkdtemp(join(tmpdir(), 'stralgo-outside-')), 'config.json');
  writeFileSync(config, JSON.stringify({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' }));
  vi.stubEnv('CONFIG_PATH', config);
  vi.stubEnv('TMDB_API_KEY', 'test-key');
  await ensureViewers({ viewers: [{ slug: 'alex', name: 'Alex' }] });
  [alex] = (await activeViewers()).map(({ id }) => id) as [number];
  await db.insert(titles).values({ imdbId: HELD, name: 'A Film', type: 'movie' });
});

const item = (imdbId: string, rating: number, n: number) => ({
  imdbId,
  name: `Named ${imdbId}`,
  type: 'movie' as const,
  rating: { rating, ratedAt: day(n) },
});
const addThree = () =>
  addSource({ kind: 'imdb_file', viewerId: alex, name: 'ratings.csv' }, [item(HELD, 9, 1), item(NEW, 7, 2), item(UNKNOWN, 3, 3)]);

const items = () => db.select().from(outsideItems).orderBy(asc(outsideItems.id));
const counts = async () =>
  Promise.all(
    [outsideSources, outsideItems, outsidePlays, outsideRatings, outsideMarks, externalWatches, titleOpinions].map((table) =>
      db.$count(table),
    ),
  );

describe('the job outside', () => {
  it('matches what the catalogue holds, adds what it does not, and answers with the date it was given', async () => {
    await addThree();
    const tmdb = client();
    await outside(tmdb);

    expect((await items()).map(({ outcome, titleId }) => [outcome, titleId])).toEqual([
      ['matched', HELD],
      ['matched', NEW],
      ['unmatched', null],
    ]);
    expect(tmdb.findByImdbId.mock.calls.map(([id]) => id)).toEqual([NEW, UNKNOWN]);
    expect(await db.select({ source: titleSources.source }).from(titleSources).where(eq(titleSources.titleId, NEW))).toEqual([
      { source: 'outside' },
    ]);
    const answers = await db.select().from(titleOpinions).orderBy(asc(titleOpinions.updatedAt));
    expect(answers.map(({ titleId, opinion, updatedAt }) => [titleId, opinion, updatedAt])).toEqual([
      [HELD, 'loved', day(1)],
      [NEW, 'liked', day(2)],
    ]);
    expect((await db.select().from(jobRequests)).map((row) => row.jobName)).toContain('rebuild');
    expect(output.join('\n')).not.toContain('ratings.csv');
  });

  it('writes nothing the second time, and asks TMDB nothing', async () => {
    await addThree();
    await outside(client());
    const before = await counts();
    await db.delete(jobRequests);
    const tmdb = client();
    await outside(tmdb);
    expect(await counts()).toEqual(before);
    expect(tmdb.findByImdbId).not.toHaveBeenCalled();
    expect(await db.$count(jobRequests)).toBe(0);
  });

  it('leaves an item of a failed call waiting, and goes on with the others', async () => {
    await addSource({ kind: 'imdb_file', viewerId: alex, name: 'f' }, [item(UNKNOWN, 5, 1), item(NEW, 7, 2), item(HELD, 9, 3)]);
    const tmdb = client();
    tmdb.findByImdbId.mockImplementation(async (imdbId) => {
      if (imdbId === UNKNOWN) throw new Error('TMDB /find returned HTTP 404');
      return found([movie.id]);
    });
    await outside(tmdb);
    expect((await items()).map(({ outcome }) => outcome)).toEqual(['waiting', 'matched', 'matched']);
  });

  it('asks TMDB no more once its key is refused, and still matches what the catalogue holds', async () => {
    await addSource({ kind: 'imdb_file', viewerId: alex, name: 'f' }, [item(NEW, 7, 1), item(UNKNOWN, 5, 2), item(HELD, 9, 3)]);
    const tmdb = client();
    tmdb.findByImdbId.mockRejectedValue(new Error('TMDB /find returned HTTP 401'));
    await outside(tmdb);
    expect(tmdb.findByImdbId).toHaveBeenCalledOnce();
    expect((await items()).map(({ outcome }) => outcome)).toEqual(['waiting', 'waiting', 'matched']);
  });

  it('marks an item that has nothing but a name, or TMDB’s id, as not matched for now', async () => {
    await addSource({ kind: 'netflix_file', viewerId: alex, name: 'f' }, [{ name: 'Only a name' }, { name: 'x', tmdbId: 1, type: 'movie' }]);
    await outside(client());
    expect((await items()).map(({ outcome }) => outcome)).toEqual(['unmatched', 'unmatched']);
  });
});

describe('what a source brought goes on to Stremio not at all', () => {
  const own = 'tt9900002';

  beforeEach(async () => {
    await db.insert(titles).values({ imdbId: own, name: 'Their Own', type: 'movie' });
    await addSource({ kind: 'netflix_file', viewerId: alex, name: 'f' }, [
      { ...item(HELD, 9, 1), plays: [{ watchedAt: day(1) }] },
    ]);
    await outside(client());
    await writeOpinion({ titleId: own, viewerId: alex, opinion: 'loved', updatedAt: day(5), givenBy: null });
    await db.insert(externalWatches).values({ titleId: own, viewerId: alex });
    expect(await db.$count(externalWatches)).toBe(2);
  });

  it('plans no mark and no like for it, and those of the person’s own answer', async () => {
    expect((await planMarks(undefined, true)).send.map(({ titleId }) => titleId)).toEqual([own]);
    expect((await planLikes()).map(({ titleId, wanted }) => [titleId, wanted])).toEqual([[own, 'loved']]);
  });

  it('asks nothing for it where answers replace what is in Stremio', async () => {
    expect((await householdWishes()).map(({ titleId, mark, like }) => [titleId, mark?.wanted, like])).toEqual([
      [own, 'watched', 'loved'],
    ]);
  });

  it('counts the answer again once the viewer has said it themselves', async () => {
    await writeOpinion({ titleId: HELD, viewerId: alex, opinion: 'loved', updatedAt: new Date(), givenBy: null });
    expect((await planLikes()).map(({ titleId }) => titleId)).toEqual([HELD, own]);
    expect((await planMarks(undefined, true)).send.map(({ titleId }) => titleId)).toEqual([HELD, own]);
  });

  it('takes nothing back that was sent before the source said the same or other', async () => {
    await insertLike({ titleId: HELD, status: 'liked', sentStatus: 'liked' });
    await insertMark({ titleId: HELD, markedAt: day(1), sentAt: day(1), itemCtime: day(1), created: true });
    expect((await planLikes()).map(({ titleId }) => titleId)).toEqual([own]);
    expect((await planMarks(undefined, true)).takeBack).toEqual([]);
  });
});

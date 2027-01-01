import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { insertMark } from '../db/stremio-marks.js';
import { insertLike } from '../db/stremio-likes.js';
import { activeViewers } from '../db/labels.js';
import { writeOpinion } from '../db/opinions.js';
import { addFeed, addSource, removeSource } from '../db/outside.js';
import { parseLetterboxdFile } from '../sources/letterboxd.js';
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
import { params } from '../engine/params.js';
import { parseNetflixViewing } from '../sources/netflix-file.js';
import { externalIdsSchema, findSchema, moviePageSchema, movieSchema, seriesPageSchema } from '../sources/tmdb.js';
import { planMarks } from './mark-watched.js';
import { outside } from './outside.js';
import { householdWishes } from './replace.js';
import { planLikes } from './send-likes.js';
import { NAME, REST, results, splitStub, WHOLE } from './test-split.js';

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
  await ensureViewers(db, { viewers: [{ slug: 'alex', name: 'Alex' }] });
  [alex] = (await activeViewers(db)).map(({ id }) => id) as [number];
  await db.insert(titles).values({ imdbId: HELD, name: 'A Film', type: 'movie' });
});

const item = (imdbId: string, rating: number, n: number) => ({
  imdbId,
  name: `Named ${imdbId}`,
  type: 'movie' as const,
  rating: { rating, ratedAt: day(n) },
});
const addThree = () =>
  addSource(db, { kind: 'imdb_file', viewerId: alex, name: 'ratings.csv' }, [item(HELD, 9, 1), item(NEW, 7, 2), item(UNKNOWN, 3, 3)]);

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
    await outside(db, tmdb);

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
    await outside(db, client());
    const before = await counts();
    await db.delete(jobRequests);
    const tmdb = client();
    await outside(db, tmdb);
    expect(await counts()).toEqual(before);
    expect(tmdb.findByImdbId).not.toHaveBeenCalled();
    expect(await db.$count(jobRequests)).toBe(0);
  });

  it('leaves an item of a failed call waiting, and goes on with the others', async () => {
    await addSource(db, { kind: 'imdb_file', viewerId: alex, name: 'f' }, [item(UNKNOWN, 5, 1), item(NEW, 7, 2), item(HELD, 9, 3)]);
    const tmdb = client();
    tmdb.findByImdbId.mockImplementation(async (imdbId) => {
      if (imdbId === UNKNOWN) throw new Error('TMDB /find returned HTTP 404');
      return found([movie.id]);
    });
    await outside(db, tmdb);
    expect((await items()).map(({ outcome }) => outcome)).toEqual(['waiting', 'matched', 'matched']);
  });

  it('asks TMDB no more once its key is refused, and still matches what the catalogue holds', async () => {
    await addSource(db, { kind: 'imdb_file', viewerId: alex, name: 'f' }, [item(NEW, 7, 1), item(UNKNOWN, 5, 2), item(HELD, 9, 3)]);
    const tmdb = client();
    tmdb.findByImdbId.mockRejectedValue(new Error('TMDB /find returned HTTP 401'));
    await outside(db, tmdb);
    expect(tmdb.findByImdbId).toHaveBeenCalledOnce();
    expect((await items()).map(({ outcome }) => outcome)).toEqual(['waiting', 'waiting', 'matched']);
  });

  it('marks an item that has nothing but a name as not matched for now', async () => {
    await addSource(db, { kind: 'netflix_file', viewerId: alex, name: 'f' }, [{ name: 'Only a name' }]);
    await outside(db, client());
    expect((await items()).map(({ outcome }) => outcome)).toEqual(['unmatched']);
  });
});

describe('what a source brought goes on to Stremio not at all', () => {
  const own = 'tt9900002';

  beforeEach(async () => {
    await db.insert(titles).values({ imdbId: own, name: 'Their Own', type: 'movie' });
    await addSource(db, { kind: 'netflix_file', viewerId: alex, name: 'f' }, [
      { ...item(HELD, 9, 1), plays: [{ watchedAt: day(1) }] },
    ]);
    await outside(db, client());
    await writeOpinion(db, { titleId: own, viewerId: alex, opinion: 'loved', updatedAt: day(5), givenBy: null });
    await db.insert(externalWatches).values({ titleId: own, viewerId: alex });
    expect(await db.$count(externalWatches)).toBe(2);
  });

  it('plans no mark and no like for it, and those of the person’s own answer', async () => {
    expect((await planMarks(db, undefined, true)).send.map(({ titleId }) => titleId)).toEqual([own]);
    expect((await planLikes(db)).map(({ titleId, wanted }) => [titleId, wanted])).toEqual([[own, 'loved']]);
  });

  it('asks nothing for it where answers replace what is in Stremio', async () => {
    expect((await householdWishes(db)).map(({ titleId, mark, like }) => [titleId, mark?.wanted, like])).toEqual([
      [own, 'watched', 'loved'],
    ]);
  });

  it('counts the answer again once the viewer has said it themselves', async () => {
    await writeOpinion(db, { titleId: HELD, viewerId: alex, opinion: 'loved', updatedAt: new Date(), givenBy: null });
    expect((await planLikes(db)).map(({ titleId }) => titleId)).toEqual([HELD, own]);
    expect((await planMarks(db, undefined, true)).send.map(({ titleId }) => titleId)).toEqual([HELD, own]);
  });

  it('takes nothing back that was sent before the source said the same or other', async () => {
    await insertLike(db, { titleId: HELD, status: 'liked', sentStatus: 'liked' });
    await insertMark(db, { titleId: HELD, markedAt: day(1), sentAt: day(1), itemCtime: day(1), created: true });
    expect((await planLikes(db)).map(({ titleId }) => titleId)).toEqual([own]);
    expect((await planMarks(db, undefined, true)).takeBack).toEqual([]);
  });
});

const FEED = readFileSync('fixtures/letterboxd/feed.xml', 'utf8');
const LANTERN = 'tt9900011';
const SALT = 'tt9900012';
const GLASS = 'tt9900013';

describe('a Letterboxd feed', () => {
  const answers: Record<string, () => Response> = {};
  const fetched: string[] = [];

  beforeEach(async () => {
    fetched.length = 0;
    for (const name of Object.keys(answers)) delete answers[name];
    vi.stubGlobal('fetch', async (url: string) => {
      const name = new URL(url).pathname.split('/')[1]!;
      fetched.push(name);
      return answers[name]!();
    });
    await db.insert(titles).values(
      [LANTERN, SALT, GLASS].map((imdbId, index) => ({
        imdbId,
        tmdbId: [9000001, 9000002, 9000003][index],
        name: imdbId,
        type: 'movie' as const,
      })),
    );
    return () => vi.unstubAllGlobals();
  });

  const connect = async (name: string, body = FEED) => {
    answers[name] = () => new Response(body);
    await addFeed(db, { viewerId: alex, name });
  };
  const nextDay = () => db.update(outsideSources).set({ readAt: day(1), refusedAt: sql`${outsideSources.refusedAt} - interval '1 day'` });

  it('becomes items, plays, marks and answers, with no call to TMDB for titles held', async () => {
    await connect('quillfeather');
    const tmdb = client();
    await outside(db, tmdb);

    expect((await items()).map(({ tmdbId, titleId }) => [tmdbId, titleId])).toEqual([
      [9000001, LANTERN],
      [9000003, GLASS],
      [9000002, SALT],
    ]);
    expect(await counts()).toEqual([1, 3, 4, 2, 3, 3, 2]);
    expect((await db.select().from(titleOpinions).orderBy(asc(titleOpinions.titleId))).map((row) => [row.titleId, row.opinion])).toEqual([
      [LANTERN, 'loved'],
      [SALT, 'disliked'],
    ]);
    expect(tmdb.fetchExternalIds).not.toHaveBeenCalled();
    expect(output.join('\n')).not.toContain('quillfeather');
  });

  it('adds a title of TMDB’s id that the catalogue does not hold', async () => {
    await connect('quillfeather', FEED.replaceAll('9000003', String(movie.id)));
    await outside(db, client());
    expect((await items())[1]).toMatchObject({ outcome: 'matched', titleId: NEW });
  });

  it('is asked for once a day, writes nothing when read again, and then only what is new', async () => {
    await connect('quillfeather');
    await outside(db, client());
    const before = await counts();
    await outside(db, client());
    expect(fetched).toEqual(['quillfeather']);

    await nextDay();
    await outside(db, client());
    expect(fetched).toEqual(['quillfeather', 'quillfeather']);
    expect(await counts()).toEqual(before);

    const fresh = `<item><letterboxd:filmTitle>Fresh</letterboxd:filmTitle><letterboxd:filmYear>2001</letterboxd:filmYear>
      <letterboxd:watchedDate>2025-04-01</letterboxd:watchedDate><tmdb:movieId>${movie.id}</tmdb:movieId></item>`;
    answers.quillfeather = () => new Response(FEED.replace('<item>', `${fresh}<item>`));
    await nextDay();
    await outside(db, client());
    const [sources, held, plays, ratings, marks, watches, opinions] = before as number[];
    expect(await counts()).toEqual([sources, held! + 1, plays! + 1, ratings, marks! + 1, watches! + 1, opinions]);
  });

  it('keeps a changed rating and a day of a film seen again on the one item', async () => {
    await connect('quillfeather');
    await outside(db, client());
    const [sources, held, plays, ratings, marks, watches, opinions] = (await counts()) as number[];

    const again = `<item><letterboxd:filmTitle>Salt</letterboxd:filmTitle><letterboxd:watchedDate>2025-04-01</letterboxd:watchedDate>
      <letterboxd:rewatch>Yes</letterboxd:rewatch><letterboxd:memberRating>5.0</letterboxd:memberRating><tmdb:movieId>9000002</tmdb:movieId></item>`;
    answers.quillfeather = () => new Response(FEED.replace('>4.5<', '>3.0<').replace('<item>', `${again}<item>`));
    await nextDay();
    await outside(db, client());
    expect(await counts()).toEqual([sources, held, plays! + 1, ratings, marks, watches, opinions]);
    const stored = await db.select({ rating: outsideRatings.rating }).from(outsideRatings).orderBy(asc(outsideRatings.itemId));
    expect(stored).toEqual([{ rating: 6 }, { rating: 10 }]);
    const [salt] = await db.select().from(titleOpinions).where(eq(titleOpinions.titleId, SALT));
    expect(salt).toMatchObject({ opinion: 'loved', updatedAt: new Date('2025-04-01') });
    const [mark] = await db.select().from(externalWatches).where(eq(externalWatches.titleId, SALT));
    expect(mark!.createdAt).toEqual(new Date('2025-04-01T12:00Z'));
  });

  it('keeps the answer of the later log once only the older one is in the feed, and takes new stars of the same day', async () => {
    const log = (on: string, stars: string) => `<item><letterboxd:filmTitle>Salt</letterboxd:filmTitle>
      <letterboxd:watchedDate>${on}</letterboxd:watchedDate><letterboxd:memberRating>${stars}</letterboxd:memberRating><tmdb:movieId>9000002</tmdb:movieId></item>`;
    const feed = (...logs: string[]) => new Response(FEED.replace(/<item>[^]*<\/item>/, logs.join('')));
    const salt = async () => (await db.select().from(titleOpinions).where(eq(titleOpinions.titleId, SALT)))[0]!;
    await connect('quillfeather');
    answers.quillfeather = () => feed(log('2025-04-01', '5.0'), log('2025-03-01', '1.0'));
    await outside(db, client());
    const before = await salt();
    expect(before).toMatchObject({ opinion: 'loved', updatedAt: new Date('2025-04-01') });

    answers.quillfeather = () => feed(log('2025-03-01', '1.0'));
    await nextDay();
    expect((await outside(db, client())).rowsWritten).toBe(0);
    expect(await salt()).toEqual(before);

    answers.quillfeather = () => feed(log('2025-04-01', '3.0'));
    await nextDay();
    await outside(db, client());
    expect(await salt()).toMatchObject({ opinion: 'fine', updatedAt: new Date('2025-04-01') });
  });

  it.each([403, 404])('notes a %i with its status, reads the other source and succeeds', async (status) => {
    await addFeed(db, { viewerId: alex, name: 'gone' });
    answers.gone = () => new Response('no', { status });
    await connect('quillfeather');

    await expect(outside(db, client())).resolves.toMatchObject({ rowsSkipped: 0 });
    const read = () => db.select().from(outsideSources).orderBy(asc(outsideSources.id));
    const [gone, other] = await read();
    expect([gone!.refusedStatus, gone!.readAt, other!.refusedStatus]).toEqual([status, null, null]);
    expect(await db.$count(outsideItems)).toBe(3);

    // Not asked again today; asked tomorrow, and the first day of the streak stays
    await outside(db, client());
    expect(fetched).toEqual(['gone', 'quillfeather']);
    await nextDay();
    await outside(db, client());
    expect((await read())[0]!.refusedSince).toEqual(gone!.refusedSince);

    answers.gone = () => new Response(FEED);
    await nextDay();
    await outside(db, client());
    expect((await read())[0]).toMatchObject({ refusedStatus: null, refusedSince: null, refusedAt: null });
  });

  it('marks a film once where a file has it too, and the file’s removal leaves the feed’s', async () => {
    await connect('quillfeather');
    await outside(db, client());
    const { items: named } = parseLetterboxdFile(readFileSync('fixtures/letterboxd/diary.csv', 'utf8'), 'diary.csv');
    const file = await addSource(db, { kind: 'letterboxd_file', viewerId: alex, name: 'diary.csv' }, named.slice(0, 1));
    const tmdb = client();
    tmdb.searchMovies.mockResolvedValue(search([9000001, "The Lantern Keeper's Daughter", '2011-05-01']));
    tmdb.fetchExternalIds.mockResolvedValue(externalIdsSchema.parse({ id: 9000001, imdb_id: LANTERN }));
    await outside(db, tmdb);

    const lantern = () =>
      Promise.all([
        db.select().from(externalWatches).where(eq(externalWatches.titleId, LANTERN)),
        db.select().from(titleOpinions).where(eq(titleOpinions.titleId, LANTERN)),
      ]);
    const [marks, opinions] = await lantern();
    expect([marks.length, opinions.length]).toEqual([1, 1]);
    await removeSource(db, alex, file);
    expect(await lantern()).toEqual([marks, opinions]);
  });

  it('gives way to a later answer, and replaces an earlier one', async () => {
    await writeOpinion(db, { titleId: LANTERN, viewerId: alex, opinion: 'fine', updatedAt: new Date('2025-02-26'), givenBy: null });
    await writeOpinion(db, { titleId: SALT, viewerId: alex, opinion: 'liked', updatedAt: new Date('2025-03-10'), givenBy: null });
    await connect('quillfeather');
    await outside(db, client());
    expect((await db.select().from(titleOpinions).orderBy(asc(titleOpinions.titleId))).map((row) => row.opinion)).toEqual([
      'loved',
      'liked',
    ]);
  });
});

describe('a series with TMDB’s id and no IMDb id of its own', () => {
  const add = () =>
    addSource(db, { kind: 'trakt', viewerId: alex, name: 'x' }, [{ name: NAME, tmdbId: REST.tmdbId, type: 'series' }]);

  it('is the title that covers it (SPEC §4.1)', async () => {
    await db.insert(titles).values({ imdbId: WHOLE.imdbId, tmdbId: WHOLE.tmdbId, name: NAME, type: 'series' });
    await add();
    await outside(db, { ...client(), ...splitStub() });
    expect((await items())[0]).toMatchObject({ outcome: 'matched', titleId: WHOLE.imdbId });
  });

  it('is not matched where none covers it', async () => {
    await add();
    await outside(db, { ...client(), ...splitStub(), searchSeries: vi.fn(async () => results()) });
    expect((await items())[0]).toMatchObject({ outcome: 'unmatched', titleId: null });
  });
});

const search = (...found: [number, string, string][]) =>
  moviePageSchema.parse({
    page: 1,
    total_pages: 1,
    total_results: found.length,
    results: found.map(([id, title, release_date]) => ({ id, title, release_date, popularity: 1 })),
  });

describe('an item with a name, a year and a type', () => {
  const named = (name: string, year: number) =>
    addSource(db, { kind: 'letterboxd_file', viewerId: alex, name: 'watched.csv' }, [{ name, year, type: 'movie' }]);

  it('is the film of that name and year, added from TMDB', async () => {
    await named(movie.title, 2014);
    const tmdb = client();
    tmdb.searchMovies.mockResolvedValue(search([movie.id, movie.title, '2014-11-28']));
    await outside(db, tmdb);
    expect((await items())[0]).toMatchObject({ outcome: 'matched', titleId: NEW });
  });

  it('is no film two years off', async () => {
    await named(movie.title, 2016);
    const tmdb = client();
    tmdb.searchMovies.mockResolvedValue(search([movie.id, movie.title, '2014-11-28']));
    await outside(db, tmdb);
    expect((await items())[0]).toMatchObject({ outcome: 'unmatched', titleId: null });
    expect(tmdb.fetchExternalIds).not.toHaveBeenCalled();
  });
});

describe('a Netflix viewing activity file', () => {
  const SERIES_ID = 60059;
  const SHOW = 'tt3032476';

  // What the catalogue holds already is found by its TMDB id, so nothing is stored for it
  beforeEach(async () => {
    await db.insert(titles).values([
      { imdbId: 'tt9900011', tmdbId: 11, name: 'A Held Film', type: 'movie' },
      { imdbId: SHOW, tmdbId: SERIES_ID, name: 'A Held Show', type: 'series' },
    ]);
  });

  const page = (results: object[]) => ({ page: 1, total_pages: 1, total_results: results.length, results });
  const tmdb = () => ({
    ...client(),
    searchMovies: vi.fn(async (query: string) =>
      moviePageSchema.parse(
        page(query === 'Harbour of Glass' ? [{ id: 11, title: query, release_date: '2001-01-01', popularity: 3 }] : []),
      ),
    ),
    searchSeries: vi.fn(async (query: string) =>
      seriesPageSchema.parse(
        page(
          ['The Salt Road', 'Twice Seen'].includes(query)
            ? [{ id: SERIES_ID, name: query, first_air_date: '2001-01-01', popularity: 3 }]
            : [],
        ),
      ),
    ),
  });

  const lines = (...titles: string[]) => ['Title,Date', ...titles.map((title, n) => `"${title}","0${n + 1}/02/2025"`)].join('\n');
  const upload = (text: string) =>
    addSource(db, { kind: 'netflix_file', viewerId: alex, name: 'viewing.csv' }, parseNetflixViewing(text).items);
  const file = lines(
    'Harbour of Glass',
    'The Salt Road: Season 1: One',
    'The Salt Road: Season 1: Two',
    'The Salt Road: Season 2: Three',
    'Nowhere at All',
  );
  const marks = () => db.select().from(externalWatches).orderBy(asc(externalWatches.titleId));

  it('is matched by name, marked by T130’s rule, left alone the second time, and removed whole', async () => {
    const source = await upload(file);
    await outside(db, tmdb());
    expect((await items()).map(({ name, type, outcome, titleId }) => [name, type, outcome, titleId])).toEqual([
      ['Harbour of Glass', 'movie', 'matched', 'tt9900011'],
      ['The Salt Road', 'series', 'matched', SHOW],
      ['Nowhere at All', 'movie', 'unmatched', null],
    ]);
    expect((await marks()).map(({ titleId, outsideSourceId }) => [titleId, outsideSourceId])).toEqual([
      [SHOW, source],
      ['tt9900011', source],
    ]);
    const before = await counts();
    const again = tmdb();
    await outside(db, again);
    expect(await counts()).toEqual(before);
    expect(again.searchMovies).not.toHaveBeenCalled();

    await removeSource(db, alex, source);
    expect(await marks()).toEqual([]);
  });

  it('marks no film for a franchise whose films read as the episodes of a show', async () => {
    const films = ['One', 'Two', 'Three', 'Four'].map((film) => `Harbour of Glass: ${film}`);
    await upload(lines(...films));
    await outside(db, tmdb());
    expect((await items()).map(({ name, type, outcome }) => [name, type, outcome])).toEqual([['Harbour of Glass', 'series', 'unmatched']]);
    expect(await marks()).toEqual([]);
  });

  it('leaves a title waiting where the search fails, names it in no log, and matches it the next time', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await upload(file);
    const failing = tmdb();
    failing.searchSeries.mockRejectedValueOnce(new Error('TMDB /search/tv returned HTTP 429'));
    await outside(db, failing);
    expect((await items()).map(({ outcome }) => outcome)).toEqual(['matched', 'waiting', 'unmatched']);
    expect(warn.mock.calls.flat().join()).not.toMatch(/Salt Road/);
    await outside(db, tmdb());
    expect((await items()).map(({ outcome }) => outcome)).toEqual(['matched', 'matched', 'unmatched']);
    warn.mockRestore();
  });

  it('is not all that is matched by name: so is a film of Letterboxd with no year and a play, and not one with a rating alone', async () => {
    const add = (name: string, text: string) =>
      addSource(db, { kind: 'letterboxd_file', viewerId: alex, name }, parseLetterboxdFile(text, name).items);
    await add('ratings.csv', 'Date,Name,Year,Letterboxd URI,Rating\n2025-02-01,Harbour of Glass,,https://boxd.it/a,5');
    await outside(db, tmdb());
    expect((await items()).map(({ outcome }) => outcome)).toEqual(['unmatched']);
    expect(await db.$count(titleOpinions)).toBe(0);
    await add('watched.csv', 'Date,Name,Year,Letterboxd URI\n2025-02-01,Harbour of Glass,,https://boxd.it/a');
    await outside(db, tmdb());
    expect((await items()).map(({ outcome, titleId }) => [outcome, titleId])).toEqual([['unmatched', null], ['matched', 'tt9900011']]);
    expect((await marks()).map(({ titleId }) => titleId)).toEqual(['tt9900011']);
  });

  it('marks a show by three different episodes, and not by one of them three times', async () => {
    await upload(lines('Twice Seen: Season 1: One', 'Twice Seen: Season 1: One', 'Twice Seen: Season 1: One'));
    await outside(db, tmdb());
    expect((await items()).map(({ outcome }) => outcome)).toEqual(['matched']);
    expect(await db.$count(outsidePlays)).toBe(3);
    expect(await marks()).toEqual([]);
  });

  it('adds no more titles than the run’s limit, and leaves the rest for the next run', async () => {
    const tmdbClient = client();
    tmdbClient.findByImdbId.mockImplementation(async () => found([movie.id]));
    const limit = params.outside_titles_a_run;
    Object.assign(params, { outside_titles_a_run: 1 });
    try {
      await addSource(db, { kind: 'imdb_file', viewerId: alex, name: 'f' }, [item(NEW, 7, 1), item(UNKNOWN, 5, 2), item(HELD, 9, 3)]);
      await outside(db, tmdbClient);
      expect((await items()).map(({ outcome }) => outcome)).toEqual(['matched', 'waiting', 'matched']);
      expect(tmdbClient.findByImdbId).toHaveBeenCalledOnce();
    } finally {
      Object.assign(params, { outside_titles_a_run: limit });
    }
  });
});

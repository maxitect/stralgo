import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  imdbRatings,
  librarySnapshots,
  titles,
  titleWikidataGenres,
  titleWikipediaCategories,
  titleWikiReads,
  wikidataGenres,
  wikipediaCategories,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { params } from '../engine/params.js';
import { BusyError, type WikiClient } from '../sources/wiki.js';
import { chainQueue } from '../schedule.js';
import { parseWikiArgs, wikiGenres, wikiRequests } from './wiki-genres.js';

const db = useTestDb();
const NOW = new Date('2026-12-28T05:52:00Z');
const days = (count: number) => new Date(NOW.getTime() + count * 86_400_000);

type Facts = Record<string, { genres?: Record<string, string>; categories?: string[] }>;
const asked: string[][] = [];
/** A stand-in that knows the titles in `facts`. The article of a title is its id with a dash. */
const wiki = (facts: Facts, onItems?: () => void): WikiClient => ({
  fetchItems: async (ids) => {
    asked.push([...ids]);
    onItems?.();
    return new Map(
      ids.flatMap((id) => {
        const { genres = {}, categories } = facts[id] ?? {};
        return facts[id] ? [[id, { item: `Q${id.slice(2)}`, article: categories ? `${id}-` : null, genres: new Map(Object.entries(genres)) }]] : [];
      }),
    );
  },
  fetchCategories: async (articles) => new Map(articles.map((article) => [article, facts[article.slice(0, -1)]!.categories!])),
});
const first: Facts = {
  tt1: { genres: { Q10: 'heist film', Q11: 'drama film' }, categories: ['Heist films', '1999 films'] },
  tt2: { genres: { Q10: 'heist film' } },
};

const add = (...ids: string[]) => db.insert(titles).values(ids.map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
const held = async () => ({
  genres: (
    await db
      .select({ titleId: titleWikidataGenres.titleId, name: wikidataGenres.name })
      .from(titleWikidataGenres)
      .innerJoin(wikidataGenres, eq(wikidataGenres.id, titleWikidataGenres.genreId))
      .orderBy(asc(titleWikidataGenres.titleId), asc(wikidataGenres.name))
  ).map((one) => `${one.titleId} ${one.name}`),
  categories: (
    await db
      .select({ titleId: titleWikipediaCategories.titleId, name: wikipediaCategories.name })
      .from(titleWikipediaCategories)
      .innerJoin(wikipediaCategories, eq(wikipediaCategories.id, titleWikipediaCategories.categoryId))
      .orderBy(asc(titleWikipediaCategories.titleId), asc(wikipediaCategories.name))
  ).map((one) => `${one.titleId} ${one.name}`),
});
const all = { genres: ['tt1 drama film', 'tt1 heist film', 'tt2 heist film'], categories: ['tt1 1999 films', 'tt1 Heist films'] };

beforeEach(async () => {
  asked.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('wiki-genres', () => {
  beforeEach(() => add('tt1', 'tt2', 'tt3'));

  it('stores what both services say, and the day', async () => {
    expect(await wikiGenres(false, NOW, wiki(first))).toEqual({ rowsRead: 3, rowsWritten: 5, rowsSkipped: 1 });
    expect(await held()).toEqual(all);
    expect(await db.select().from(titleWikiReads).orderBy(asc(titleWikiReads.titleId))).toEqual([
      { titleId: 'tt1', itemId: 'Q1', readAt: NOW },
      { titleId: 'tt2', itemId: 'Q2', readAt: NOW },
      { titleId: 'tt3', itemId: null, readAt: NOW },
    ]);
  });

  it('asks nothing and writes nothing the next day, and changes no fact when it reads the same again', async () => {
    await wikiGenres(false, NOW, wiki(first));
    const reads = await db.select().from(titleWikiReads).orderBy(asc(titleWikiReads.titleId));
    expect(await wikiGenres(false, days(1), wiki(first))).toEqual({ rowsRead: 0, rowsWritten: 0, rowsSkipped: 0 });
    expect(asked).toHaveLength(1);
    expect(await db.select().from(titleWikiReads).orderBy(asc(titleWikiReads.titleId))).toEqual(reads);
    expect(await wikiGenres(false, days(params.wiki_refresh_days + 1), wiki(first))).toEqual({ rowsRead: 3, rowsWritten: 0, rowsSkipped: 1 });
    expect(await held()).toEqual(all);
  });

  it('follows a change, a new name of a genre included', async () => {
    await wikiGenres(false, NOW, wiki(first));
    const changed = { tt2: { genres: { Q10: 'caper film' } }, tt1: { genres: { Q10: 'caper film' }, categories: ['Heist films', '2000 films'] } };
    expect(await wikiGenres(false, days(200), wiki(changed))).toMatchObject({ rowsWritten: 3 });
    expect(await held()).toEqual({ genres: ['tt1 caper film', 'tt2 caper film'], categories: ['tt1 2000 films', 'tt1 Heist films'] });
  });

  it('leaves a title what it had when no item is found any more, or its article is missing', async () => {
    await wikiGenres(false, NOW, wiki(first));
    const gone = wiki({ tt1: { genres: first.tt1!.genres!, categories: [] } });
    expect(await wikiGenres(false, days(200), { ...gone, fetchCategories: async () => new Map() })).toMatchObject({ rowsWritten: 0 });
    expect(await held()).toEqual(all);
    expect((await db.select().from(titleWikiReads).where(eq(titleWikiReads.titleId, 'tt2')))[0]).toMatchObject({ itemId: 'Q2', readAt: days(200) });
  });

  it('refuses an id that is no item', async () => {
    await expect(db.insert(titleWikiReads).values({ titleId: 'tt1', itemId: 'tt1', readAt: NOW })).rejects.toThrow();
    await expect(db.insert(wikidataGenres).values({ id: '10', name: 'heist film' })).rejects.toThrow();
  });
});

describe('a failure', () => {
  const many = Array.from({ length: 120 }, (_, i) => `tt${1000 + i}`);
  const facts = Object.fromEntries(many.map((id) => [id, { genres: { Q10: 'heist film' } }]));
  const failing = (error: Error, ...calls: number[]) => wiki(facts, () => {
    if (calls.includes(asked.length)) throw error;
  });
  const count = () => db.$count(titleWikidataGenres);
  let odd: Error;
  beforeEach(async () => {
    await add(...many);
    odd = new SyntaxError('no JSON');
  });

  it('of a busy service ends the run and keeps what was read, and the next goes on from there', async () => {
    expect(await wikiGenres(false, NOW, failing(new BusyError('busy'), 2))).toMatchObject({ rowsRead: 50 });
    expect(await count()).toBe(50);
    expect(await wikiGenres(false, days(1), wiki(facts))).toMatchObject({ rowsWritten: 70 });
    expect(asked.flat().slice(100, 150).some((id) => asked[0]!.includes(id))).toBe(false);
  });

  it('is told when nothing was read, and loses nothing', async () => {
    await wikiGenres(false, NOW, wiki(facts));
    await expect(wikiGenres(false, days(200), failing(new BusyError('busy'), 4))).rejects.toThrow('busy');
    await expect(wikiGenres(false, days(200), failing(new Error('Wikidata did not answer'), 5))).rejects.toThrow('did not answer');
    expect(await count()).toBe(120);
  });

  it('to read one reply leaves its titles for later, and three in a row end the run', async () => {
    expect(await wikiGenres(false, NOW, failing(odd, 1))).toMatchObject({ rowsRead: 70 });
    asked.length = 0;
    await expect(wikiGenres(false, days(200), failing(odd, 1, 2, 3))).rejects.toThrow('no JSON');
    expect(await count()).toBe(70);
  });

  it('stops no other chain', async () => {
    const ran: string[] = [];
    const run = chainQueue({
      'wiki-genres': () => wikiGenres(false, NOW, failing(new Error('down'), 1)).then(() => {}),
      rebuild: async () => void ran.push('rebuild'),
    });
    void run({ at: '05:52', jobs: ['wiki-genres'] });
    await run({ at: '06:15', jobs: ['rebuild'] });
    expect(ran).toEqual(['rebuild']);
  });
});

describe('what is asked about', () => {
  const waiting = (count: number, readAt: Date | null, from = 0) =>
    Array.from({ length: count }, (_, i) => ({ imdbId: `tt${100_000 + from + i}`, readAt, votes: i }));

  it('is what was never read, the most voted first, then what was read longest ago', () => {
    const found = wikiRequests([...waiting(60, null), ...waiting(60, days(-100), 100), ...waiting(60, days(-120), 200)], NOW);
    expect(found.map((one) => one.length)).toEqual([50, 50, 50, 30]);
    expect(found[0]).not.toContain('tt100000');
    expect(found[0]).toEqual([...found[0]!].sort());
    expect(found[1]!.filter((id) => id >= 'tt100200')).toHaveLength(40);
  });

  it('is filled up to a whole request, so that a new title never goes alone', () => {
    const [only, ...others] = wikiRequests([...waiting(1, null), ...waiting(200, days(-1), 100)], NOW);
    expect(others).toEqual([]);
    expect(only).toHaveLength(50);
    expect(only).toContain('tt100000');
    expect(wikiRequests(waiting(200, days(-1)), NOW)).toEqual([]);
  });

  it('is the same whatever stands in the library', async () => {
    const ids = Array.from({ length: 70 }, (_, i) => `tt${1000 + i}`);
    await add(...ids);
    await db.insert(imdbRatings).values(ids.map((imdbId, i) => ({ imdbId, averageRating: 7, voteCount: 1000 - i })));
    await wikiGenres(false, NOW, wiki({}));
    const before = asked.splice(0);
    await db.delete(titleWikiReads);
    await db.insert(librarySnapshots).values({
      titleId: 'tt1069',
      name: 'tt1069',
      stremioType: 'movie',
      removed: false,
      temp: false,
      mtime: NOW,
      timeWatched: 1,
      timeOffset: 1,
      duration: 1,
      overallTimeWatched: 1,
      timesWatched: 1,
      flaggedWatched: 1,
    });
    await wikiGenres(false, NOW, wiki({}));
    expect(asked).toEqual(before);
    expect(asked.flat().every((id) => /^tt\d+$/.test(id))).toBe(true);
  });
});

it('takes `--all` and nothing else', () => {
  expect(parseWikiArgs(['--all'])).toBe(true);
  expect(parseWikiArgs([])).toBe(false);
  expect(() => parseWikiArgs(['--library'])).toThrow();
});

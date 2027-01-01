import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ensureViewers } from './viewers.js';
import { configSchema } from '../config.js';
import {
  categoryCorrections,
  companies,
  genres,
  imdbRatings,
  people,
  titleCompanies,
  titleGenres,
  titlePeople,
  titles,
} from './schema/index.js';
import { useTestDb } from './test-db.js';
import { forgetCategoryMembers, search, searchTitles } from './title-search.js';

const db = useTestDb();

// Invented throughout
const FILMS = [
  // id, name, year, votes
  [1, 'The Quartz Heist', '1999', 900],
  [2, 'Marigold Lane', '2001', 800],
  [3, 'Vélimar', '1999', 700],
  [4, 'Copper-Kite', '2003', 600],
  [5, 'The Tales of Ysolde: A Lantern', '2004', 500],
  [6, 'Ember and Ash', '2005', 400],
  [7, "Harbour's Eleven", '2006', 300],
  [8, 'Ottoline Brask', '2007', 200],
  [9, 'Pim', '2008', 100],
  [10, 'Pimlico Nights', '2009', 5000],
] as const;
const id = (number: number) => `tt99000${String(number).padStart(2, '0')}`;

const PEOPLE = [
  [1, 'Ottoline Brask'],
  [2, 'Bartholomew Quill'],
  [3, 'Zoë Inventée'],
  [4, 'Sam Rivers'],
  [5, 'Sam Rivers'],
] as const;

beforeEach(async () => {
  forgetCategoryMembers();
  await ensureViewers(db, configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' }));
  await db.insert(titles).values(
    FILMS.map(([number, name, year]) => ({ imdbId: id(number), name, type: 'movie' as const, releaseDate: `${year}-05-01` })),
  );
  await db.insert(imdbRatings).values(FILMS.map(([number, , , votes]) => ({ imdbId: id(number), averageRating: 7, voteCount: votes })));
  await db.insert(people).values(PEOPLE.map(([personId, name]) => ({ id: personId, name })));
  await db.insert(titlePeople).values([
    { titleId: id(1), personId: 1, role: 'director' },
    { titleId: id(2), personId: 1, role: 'director' },
    { titleId: id(6), personId: 1, role: 'cast', billingOrder: 0 },
    { titleId: id(1), personId: 2, role: 'cast', billingOrder: 1 },
    { titleId: id(4), personId: 2, role: 'creator' },
    { titleId: id(3), personId: 3, role: 'cast', billingOrder: 0 },
    { titleId: id(4), personId: 4, role: 'director' },
    { titleId: id(5), personId: 5, role: 'cast', billingOrder: 0 },
  ]);
  // TMDB's crime, which the concept of heists does not need
  await db.insert(genres).values({ id: 35, name: 'Comedy' });
  await db.insert(titleGenres).values([{ titleId: id(2), genreId: 35 }, { titleId: id(6), genreId: 35 }]);
  await db.insert(categoryCorrections).values([
    { titleId: id(1), category: 'heist', belongs: true },
    { titleId: id(7), category: 'heist', belongs: true },
  ]);
});

const nameOf = new Map<string, string>(FILMS.map(([number, name]) => [id(number), name]));
const found = async (query: string) =>
  (await search(db, query)).map(({ label, close, titleIds }) => ({ label, close, titles: titleIds.map((one) => nameOf.get(one)) }));
const first = async (query: string) => (await searchTitles(query, 3)).map((one) => nameOf.get(one));

describe('a person', () => {
  it('gives their titles, the best known first, a group for each thing they did', async () => {
    expect(await found('ottoline')).toMatchObject([
      { label: 'By name', titles: ['Ottoline Brask'] },
      { label: 'Directed by Ottoline Brask', titles: ['The Quartz Heist', 'Marigold Lane'] },
      { label: 'With Ottoline Brask', titles: ['Ember and Ash'] },
    ]);
  });

  it('is found as a creator and as an actor, with and without accents, by a part of the name', async () => {
    expect((await found('barthol')).map(({ label }) => label)).toEqual(['Created by Bartholomew Quill', 'With Bartholomew Quill']);
    for (const query of ['zoe inventee', 'Zoë Inventée', 'INVENT', 'inventeezoe']) {
      expect((await found(query)).map(({ label }) => label), query).toEqual(
        query === 'inventeezoe' ? [] : ['With Zoë Inventée'],
      );
    }
  });

  it('is two groups where two have one name, told apart by what each is known for', async () => {
    const groups = await search(db, 'sam rivers');
    expect(groups.map(({ label, about }) => `${label}: ${about}`)).toEqual([
      'Directed by Sam Rivers: Known for Copper-Kite',
      'With Sam Rivers: Known for The Tales of Ysolde: A Lantern',
    ]);
  });
});

describe('a typo', () => {
  it.each([
    ['a letter too many', 'quarrtz heist', 'The Quartz Heist'],
    ['a letter too few', 'marigld lane', 'Marigold Lane'],
    ['a wrong letter', 'velimor', 'Vélimar'],
    ['two swapped', 'marigodl', 'Marigold Lane'],
    ['a missing hyphen', 'copperkite', 'Copper-Kite'],
    ['a missing space', 'marigoldlane', 'Marigold Lane'],
    ['words left out and in another order', 'lantern ysolde', 'The Tales of Ysolde: A Lantern'],
    ['figures for words', "harbour's 11", "Harbour's Eleven"],
    ['and for &', 'ember & ash', 'Ember and Ash'],
  ])('is forgiven: %s', async (_, query, name) => {
    expect((await first(query))[0]).toBe(name);
  });

  it('is said to be one, and is not looked for where something holds what was typed', async () => {
    expect(await found('marigld')).toMatchObject([{ close: true }]);
    // "Pimm" is a typo away from "Pim", which holds what was typed
    expect(await found('pim')).toMatchObject([{ close: false, titles: ['Pim', 'Pimlico Nights'] }]);
  });

  it('is not forgiven in a word under four letters', async () => {
    expect(await found('pum')).toEqual([]);
  });

  it('is forgiven in the name of a person too', async () => {
    expect((await found('bartolomew')).map(({ label }) => label)).toContain('Created by Bartholomew Quill');
  });
});

describe('categories and several words', () => {
  it('gives the titles of a category by its name, as they are sorted', async () => {
    expect(await found('heist')).toMatchObject([
      { label: 'By name', titles: ['The Quartz Heist'] },
      { label: 'Heists', titles: ['The Quartz Heist', "Harbour's Eleven"] },
    ]);
  });

  it('puts a person and a category together', async () => {
    expect(await found('brask heist')).toMatchObject([{ label: 'Directed by Ottoline Brask · Heists', titles: ['The Quartz Heist'] }]);
  });

  it('puts a person and a year together', async () => {
    expect(await found('brask 2001')).toMatchObject([{ label: 'Directed by Ottoline Brask · 2001', titles: ['Marigold Lane'] }]);
  });

  it('puts two people together, each way that they made something', async () => {
    expect(await found('brask quill')).toMatchObject([{ label: 'Directed by Ottoline Brask · With Bartholomew Quill', titles: ['The Quartz Heist'] }]);
  });

  it('finds nothing for what holds no letter or figure', async () => {
    for (const query of ['&', '%', '_', '\\', "'", '👍']) expect(await found(query), query).toEqual([]);
  });

  it('gives nothing where the words fit nothing together', async () => {
    expect(await found('inventee heist')).toEqual([]);
    expect(await found('xqzv')).toEqual([]);
  });
});

describe('the words of names', () => {
  it('follow a name that is added or changed', async () => {
    await db.insert(companies).values({ id: 1, name: 'Invented Lighthouse' });
    await db.insert(titleCompanies).values({ titleId: id(2), companyId: 1 });
    expect((await found('lighthose')).map(({ label }) => label)).toEqual(['From Invented Lighthouse']);
    await db.update(companies).set({ name: 'Invented Windmill' });
    expect((await found('windmil')).map(({ label }) => label)).toEqual(['From Invented Windmill']);
  });

  it('are read as a restore reads them, with no search path', async () => {
    const { rows } = await db.transaction(async (tx) => {
      await tx.execute(sql`set local search_path to ''`);
      return tx.execute(sql`select public.search_terms('Ocean''s Eleven') as terms`);
    });
    expect(rows[0]!.terms).toEqual(expect.arrayContaining(['oceans', '11', 'oceans11']));
  });
});

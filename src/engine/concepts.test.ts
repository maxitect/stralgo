import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { categoryTitles, imdbTitles } from './categories.js';
import { concepts, correctedGenres, imdbCounterparts } from './concepts.js';
import { conceptTitles, type ConceptTags } from './tastes.js';

// Public titles and what is publicly said of them, as TMDB, IMDb, Wikidata and Wikipedia (CC BY-SA 4.0) tag them
// Of the last two, the names that the rules of some concept go by
const fixture = (name: string): unknown => JSON.parse(readFileSync(`fixtures/concepts/${name}.json`, 'utf8'));
const titles = z.array(z.tuple([z.string(), z.enum(['movie', 'series']), z.string()]));
const testSet = z.record(z.string(), z.object({ belongs: titles, not: titles })).parse(fixture('test-set'));
const facts = z
  .array(
    z.object({
      titleId: z.string(),
      name: z.string(),
      collectionId: z.number().nullable(),
      overview: z.string().nullable(),
      genres: z.array(z.number()),
      imdbGenres: z.array(z.string()),
      keywords: z.array(z.tuple([z.number(), z.string()])),
      wikidataGenres: z.array(z.string()).default([]),
      wikipediaCategories: z.array(z.string()).default([]),
    }),
  )
  .parse(fixture('facts'));

const tags: ConceptTags = {
  genres: facts.flatMap(({ titleId, genres }) => genres.map((genreId) => ({ titleId, genreId }))),
  imdbGenres: facts.flatMap(({ titleId, imdbGenres }) => imdbGenres.map((genre) => ({ titleId, genre }))),
  keywords: facts.flatMap(({ titleId, keywords }) => keywords.map(([keywordId, name]) => ({ titleId, keywordId, name }))),
  collections: facts,
  texts: facts,
  wikidataGenres: facts.flatMap(({ titleId, wikidataGenres }) => wikidataGenres.map((name) => ({ titleId, name }))),
  wikipediaCategories: facts.flatMap(({ titleId, wikipediaCategories }) => wikipediaCategories.map((name) => ({ titleId, name }))),
};
const byRules = conceptTitles(concepts, tags);
const withImdb = categoryTitles(byRules, imdbTitles(tags.imdbGenres), { covers: new Map(), named: [], corrections: [] });

const resultsOf = (members: ReturnType<typeof conceptTitles>) =>
  Object.entries(testSet).map(([slug, { belongs, not }]) => {
    const found = members.get(slug as (typeof concepts)[number]['slug'])!;
    const missed = belongs.filter(([id]) => !found.has(id));
    const wrong = not.filter(([id]) => found.has(id));
    return { slug, belongs, missed, wrong, right: belongs.length - missed.length };
  });
type Result = ReturnType<typeof resultsOf>[number];
const names = (list: z.infer<typeof titles>) => list.map(([, , name]) => name);
const taken = (one: Result) => one.right + one.wrong.length;

describe('the test set of concepts', () => {
  it('covers every concept, with recorded facts of every title', () => {
    expect(Object.keys(testSet).sort()).toEqual(concepts.map(({ slug }) => slug).sort());
    const recorded = new Set(facts.map(({ titleId }) => titleId));
    const listed = Object.values(testSet).flatMap(({ belongs, not }) => [...belongs, ...not]);
    expect(listed.filter(([id]) => !recorded.has(id))).toEqual([]);
  });

  // A genre that fails this is no counterpart of the concept (SPEC §8.3)
  it.each([['Music', 'music'], ['News', 'news'], ['Game-Show', 'game-shows']])(
    'names titles that IMDb gives the genre %s and that are not of the concept, which stay out',
    (genre, slug) => {
      const given = new Set(facts.flatMap((one) => (one.imdbGenres.includes(genre) ? [one.titleId] : [])));
      const named = testSet[slug]!.not.filter(([id]) => given.has(id));
      expect(named).not.toEqual([]);
      expect(imdbCounterparts.has(slug)).toBe(false);
      expect(names(named.filter(([id]) => withImdb.get(slug)!.has(id)))).toEqual([]);
    },
  );
});

describe.each([['by the rules alone', byRules], ['with the genres of IMDb', withImdb]])('the test set of concepts, %s,', (_way, members) => {
  const results = resultsOf(members);
  const total = (pick: (one: Result) => number) => results.reduce((sum, one) => sum + pick(one), 0);

  it('is taken in rightly: nine of ten for the list, and eight of ten for each concept', () => {
    expect(total((one) => one.right) / total(taken)).toBeGreaterThanOrEqual(0.9);
    const under = results.filter((one) => one.right / taken(one) < 0.8);
    expect(under.map(({ slug, wrong }) => [slug, names(wrong)])).toEqual([]);
  });

  it('is found: eight of ten of what clearly belongs, concept by concept', () => {
    expect(total((one) => one.right) / total((one) => one.belongs.length)).toBeGreaterThanOrEqual(0.8);
    const under = results.filter((one) => one.right / one.belongs.length < 0.8);
    expect(under.map(({ slug, missed }) => [slug, names(missed)])).toEqual([]);
  });

  it.each(['movie', 'series'])('finds nine of ten horror titles of type %s', (type) => {
    const { belongs, missed } = results.find(({ slug }) => slug === 'horror')!;
    const ofType = (list: z.infer<typeof titles>) => list.filter((one) => one[1] === type);
    expect(1 - ofType(missed).length / ofType(belongs).length, names(ofType(missed)).join()).toBeGreaterThanOrEqual(0.9);
  });

  it('does not put Sherlock under doctors and hospitals', () => {
    expect(testSet.medical!.not.map(([, , name]) => name)).toContain('Sherlock (2010)');
    expect(results.find(({ slug }) => slug === 'medical')!.wrong.map(([, , name]) => name)).not.toContain('Sherlock (2010)');
  });
});

describe('a title’s genres, put right', () => {
  const said = (corrections: Record<string, boolean>) => Object.entries(corrections).map(([category, belongs]) => ({ category, belongs }));
  const crime = { id: 80, name: 'Crime' };

  it('are TMDB’s where nobody said anything of them', () => {
    expect(correctedGenres([crime, { id: 10770, name: 'TV Movie' }], [])).toEqual(['Crime', 'TV Movie']);
    expect(correctedGenres([crime], said({ crime: true, heist: true, 'star-wars': true }))).toEqual(['Crime']);
  });

  it('lose what the title was taken out of, and have what it was put in first', () => {
    expect(correctedGenres([crime, { id: 18, name: 'Drama' }], said({ crime: false, horror: true }))).toEqual(['Horror', 'Drama']);
  });

  it('keep the other half of a genre that is two at once', () => {
    const both = [{ id: 10765, name: 'Sci-Fi & Fantasy' }];
    expect(correctedGenres(both, said({ fantasy: true }))).toEqual(['Sci-Fi & Fantasy']);
    expect(correctedGenres(both, said({ fantasy: false }))).toEqual(['Science fiction']);
    expect(correctedGenres(both, said({ fantasy: false, 'science-fiction': false }))).toEqual([]);
  });
});

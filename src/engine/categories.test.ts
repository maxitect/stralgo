import { describe, expect, it } from 'vitest';
import { categoryChanges, categoryTitles, imdbTitles, type Judged, whoSays } from './categories.js';
import { conceptNames, concepts, imdbCounterparts, listed, retired } from './concepts.js';
import { askedChannels, askedStudios } from './studios.js';

const members = (titles: Record<string, string[]>) => new Map(Object.entries(titles).map(([slug, ids]) => [slug, new Set(ids)]));
const all = new Set(['sport', 'crime']);
const nothing: Judged = { covers: new Map(), named: [], corrections: [] };
const unlisted = imdbTitles([]);
const about = (titleId: string, category: string) => ({ titleId, category, verdict: 'about' as const });

describe('the titles of a category', () => {
  const rules = members({ sport: ['a', 'b'], crime: ['a'] });

  it('are those of the rules while nothing is judged', () => {
    expect(categoryTitles(rules, unlisted, nothing)).toEqual(rules);
  });

  it('follow the judgement, which takes out as well as in, and leave a title not judged to the rules', () => {
    const judged = { ...nothing, covers: new Map([['a', all]]), named: [about('a', 'crime')] };
    expect(categoryTitles(rules, unlisted, judged)).toEqual(members({ sport: ['b'], crime: ['a'] }));
  });

  it('do not hold what the model was unsure of', () => {
    const named = [{ titleId: 'a', category: 'sport', verdict: 'unsure' as const }];
    expect(categoryTitles(rules, unlisted, { ...nothing, covers: new Map([['a', all]]), named }).get('sport')).toEqual(new Set(['b']));
  });

  it('are left to the rules in a category that came after the title was judged', () => {
    const covers = new Map([['a', new Set(['crime'])]]);
    expect(categoryTitles(rules, unlisted, { ...nothing, covers }).get('sport')).toEqual(new Set(['a', 'b']));
  });

  it('are what a person says, against judgement and rules', () => {
    const corrections = [
      { titleId: 'a', category: 'crime', belongs: false },
      { titleId: 'b', category: 'sport', belongs: false },
      { titleId: 'c', category: 'sport', belongs: true },
      { titleId: 'c', category: 'left-the-list', belongs: true },
    ];
    const judged = { covers: new Map([['a', all]]), named: [about('a', 'crime')], corrections };
    expect(categoryTitles(rules, unlisted, judged)).toEqual(members({ sport: ['c'], crime: [] }));
  });
});

describe('who says so', () => {
  it('is the one whose word decides, for every mix of a person, IMDb, the model and the rules', () => {
    const titles: string[] = [];
    const [ruled, listedAs, covers, named, corrections]: [string[], string[], Map<string, Set<string>>, Judged['named'][number][], Judged['corrections'][number][]] =
      [[], [], new Map(), [], []];
    const expected = new Map<string, { by: string; belongs: boolean }>();
    for (const person of [undefined, true, false]) {
      for (const imdb of [true, false]) {
        for (const model of [undefined, true, false]) {
          for (const rule of [true, false]) {
            const id = `${person} ${imdb} ${model} ${rule}`;
            titles.push(id);
            if (rule) ruled.push(id);
            if (imdb) listedAs.push(id);
            if (model !== undefined) covers.set(id, all);
            if (model) named.push(about(id, 'crime'));
            if (person !== undefined) corrections.push({ titleId: id, category: 'crime', belongs: person });
            expected.set(
              id,
              person !== undefined
                ? { by: 'person', belongs: person }
                : imdb
                  ? { by: 'imdb', belongs: true }
                  : model !== undefined
                    ? { by: 'model', belongs: model }
                    : { by: 'rules', belongs: rule },
            );
          }
        }
      }
    }
    const [byRules, byImdb, judged] = [members({ crime: ruled }), members({ crime: listedAs }), { covers, named, corrections }];
    const says = whoSays(byRules, byImdb, judged);
    expect(new Map(titles.map((id) => [id, says(id, 'crime')]))).toEqual(expected);
    // And it is never at odds with the list
    expect(new Set(titles.filter((id) => says(id, 'crime').belongs))).toEqual(categoryTitles(byRules, byImdb, judged).get('crime'));
  });
});

describe('a genre of IMDb', () => {
  const genres = (titleId: string, ...names: string[]) => names.map((genre) => ({ titleId, genre }));
  const judged = (...named: Judged['named']): Judged => ({
    covers: new Map([['a', new Set(imdbCounterparts.keys())]]),
    named,
    corrections: [],
  });

  it.each([...imdbCounterparts])('decides that a title is of %s, against the judgement and the rules, but not against a person', (slug, genre) => {
    const rules = members({ [slug]: [] });
    const imdb = imdbTitles([...genres('a', genre), ...genres('b', genre)]);
    // One title was judged not to be of it, the other is not by the rules
    expect(categoryTitles(rules, imdb, judged())).toEqual(members({ [slug]: ['a', 'b'] }));
    const corrections = ['a', 'b'].map((titleId) => ({ titleId, category: slug, belongs: false }));
    expect(categoryTitles(rules, imdb, { ...judged(), corrections })).toEqual(members({ [slug]: [] }));
  });

  it('that is missing is no "no": the judgement and the rules hold, with three others and with fewer', () => {
    const rules = members({ thriller: ['b'], crime: [] });
    for (const names of [['Action', 'Adventure', 'Drama'], ['Action']]) {
      const imdb = imdbTitles([...genres('a', ...names), ...genres('b', ...names)]);
      const found = categoryTitles(rules, imdb, judged(about('a', 'thriller')));
      expect(found).toEqual(members({ thriller: ['a', 'b'], crime: [] }));
    }
  });

  it('decides nothing where no concept is the same thing', () => {
    const names = ['Adult', 'Biography', 'Film-Noir', 'Game-Show', 'Music', 'News', 'Short'];
    expect([...imdbTitles(genres('a', ...names)).values()].filter(({ size }) => size)).toEqual([]);
  });

  it('is named for concepts of the list alone', () => {
    const slugs = new Set(concepts.map(({ slug }) => slug));
    expect([...imdbCounterparts.keys()].filter((slug) => !slugs.has(slug))).toEqual([]);
  });
});

it('lists what joined and left, among the titles asked about', () => {
  const before = members({ sport: ['a', 'b', 'x'], crime: [] });
  const after = members({ sport: ['b', 'c'], crime: ['a'] });
  expect(categoryChanges(before, after, ['a', 'b', 'c'])).toEqual([
    { titleId: 'a', category: 'sport', joined: false },
    { titleId: 'c', category: 'sport', joined: true },
    { titleId: 'a', category: 'crime', joined: true },
  ]);
});

describe('the list', () => {
  it('names each concept and universe once', () => {
    expect(new Set(listed.map(({ slug }) => slug)).size).toBe(listed.length);
  });

  it('uses no slug again that has left it, so that no answer is taken for one about something else', () => {
    const gone = retired.flatMap(({ from }) => Object.keys(from));
    expect(gone.filter((slug) => conceptNames.has(slug))).toEqual([]);
    const now = new Set(concepts.map(({ slug }) => slug));
    expect(retired.flatMap(({ to }) => [...to] as string[]).filter((slug) => !now.has(slug))).toEqual([]);
  });

  it('keeps the news', () => expect(conceptNames.has('news')).toBe(true));

  it.each([['studios', askedStudios], ['channels', askedChannels]])('of %s is short and names none twice', (_name, ids) => {
    expect(ids.length).toBeLessThanOrEqual(50);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

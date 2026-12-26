import { describe, expect, it } from 'vitest';
import { categoryChanges, categoryTitles, type Judged } from './categories.js';
import { conceptNames, concepts, listed, retired } from './concepts.js';
import { askedChannels, askedStudios } from './studios.js';

const members = (titles: Record<string, string[]>) => new Map(Object.entries(titles).map(([slug, ids]) => [slug, new Set(ids)]));
const all = new Set(['sport', 'crime']);
const nothing: Judged = { covers: new Map(), named: [], corrections: [] };
const about = (titleId: string, category: string) => ({ titleId, category, verdict: 'about' as const });

describe('the titles of a category', () => {
  const rules = members({ sport: ['a', 'b'], crime: ['a'] });

  it('are those of the rules while nothing is judged', () => {
    expect(categoryTitles(rules, nothing)).toEqual(rules);
  });

  it('follow the judgement, which takes out as well as in, and leave a title not judged to the rules', () => {
    const judged = { ...nothing, covers: new Map([['a', all]]), named: [about('a', 'crime')] };
    expect(categoryTitles(rules, judged)).toEqual(members({ sport: ['b'], crime: ['a'] }));
  });

  it('do not hold what the model was unsure of', () => {
    const named = [{ titleId: 'a', category: 'sport', verdict: 'unsure' as const }];
    expect(categoryTitles(rules, { ...nothing, covers: new Map([['a', all]]), named }).get('sport')).toEqual(new Set(['b']));
  });

  it('are left to the rules in a category that came after the title was judged', () => {
    const covers = new Map([['a', new Set(['crime'])]]);
    expect(categoryTitles(rules, { ...nothing, covers }).get('sport')).toEqual(new Set(['a', 'b']));
  });

  it('are what a person says, against judgement and rules', () => {
    const corrections = [
      { titleId: 'a', category: 'crime', belongs: false },
      { titleId: 'b', category: 'sport', belongs: false },
      { titleId: 'c', category: 'sport', belongs: true },
      { titleId: 'c', category: 'left-the-list', belongs: true },
    ];
    const judged = { covers: new Map([['a', all]]), named: [about('a', 'crime')], corrections };
    expect(categoryTitles(rules, judged)).toEqual(members({ sport: ['c'], crime: [] }));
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

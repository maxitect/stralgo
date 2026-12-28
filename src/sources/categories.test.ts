import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { categoryTitles, disagreements, expectedOfNamed, imdbTitles, namedCases } from '../engine/categories.js';
import { listed } from '../engine/concepts.js';
import { placed } from '../engine/placed.js';
import { categoriesHash, categoriesInput, categoriesPrompt, categoriesReplyFormat, categoriesReplySchema, namedByNumber } from './categories.js';
import { definitions } from './category-definitions.js';

describe('the definitions of the categories', () => {
  it('cover every concept and universe, and nothing else', () => {
    expect(Object.keys(definitions).sort()).toEqual(listed.map(({ slug }) => slug).sort());
  });

  it('stand in the prompt under their slugs', () => {
    for (const { slug } of listed) expect(categoriesPrompt).toContain(`${slug} (`);
    expect(categoriesPrompt).not.toContain('undefined');
  });

  it('leave out what is worked out from others, which nobody is asked about', () => {
    const asked = JSON.stringify(categoriesReplyFormat);
    for (const { slug, name } of placed) {
      expect(definitions).not.toHaveProperty(slug);
      expect(categoriesPrompt).not.toContain(slug);
      expect(categoriesPrompt).not.toContain(name);
      expect(asked).not.toContain(slug);
    }
  });
});

describe('the reply', () => {
  const schema = categoriesReplySchema(listed.map(({ slug }) => slug));
  const reply = (category: string) => ({
    titles: [{ number: 1, categories: [{ category, reason: 'about a football team', verdict: 'about' }] }],
  });

  it('names listed categories only, in any capitals', () => {
    expect(schema.parse(reply('Sport')).titles[0]!.categories[0]!.category).toBe('sport');
    expect(schema.safeParse(reply('football')).success).toBe(false);
  });

  it('is asked for in a schema that structured outputs take', () => {
    const text = JSON.stringify(categoriesReplyFormat.schema);
    expect(text).toContain('"sport"');
    expect(text).not.toMatch(/"(minimum|maximum|\$schema)"/);
  });
});

it('numbers the titles of a request from 1', () => {
  const facts = { name: 'Alex', year: 2001, type: 'film', genres: [], imdbGenres: ['Sport'], wikidataGenres: ['boxing film'], wikipediaCategories: [], keywords: [], overview: null } as const;
  expect(JSON.parse(categoriesInput([facts, { ...facts, name: 'Sam' }]))).toMatchObject([
    { number: 1, name: 'Alex', genres: [], imdbGenres: ['Sport'], wikidataGenres: ['boxing film'], wikipediaCategories: [] },
    { number: 2, name: 'Sam' },
  ]);
});

describe('the named cases', () => {
  // What `claude-sonnet-5-6` answered in the pilot of T074, as it came
  const recorded = JSON.parse(readFileSync('fixtures/categories/named.json', 'utf8')) as { titles: string[]; reply: unknown };
  const schema = categoriesReplySchema(listed.map(({ slug }) => slug));
  const named = namedByNumber(schema.parse(recorded.reply), recorded.titles.length);
  const covers = new Map(recorded.titles.map((id) => [id, new Set(listed.map(({ slug }) => slug))]));
  const judged = { covers, named: recorded.titles.flatMap((titleId, i) => named.get(i + 1)!.map((one) => ({ titleId, ...one }))) };

  it('are judged right, each of them', () => {
    expect(namedCases.map(({ titleId }) => titleId).sort()).toEqual([...recorded.titles].sort());
    expect(disagreements(judged, expectedOfNamed)).toEqual([]);
  });

  it('go into the categories they were judged for, whatever the rules say, with IMDb’s genres too', () => {
    const facts = JSON.parse(readFileSync('fixtures/concepts/facts.json', 'utf8')) as { titleId: string; imdbGenres: string[] }[];
    const rows = facts
      .filter(({ titleId }) => recorded.titles.includes(titleId))
      .flatMap(({ titleId, imdbGenres }) => imdbGenres.map((genre) => ({ titleId, genre })));
    expect(new Set(rows.map(({ titleId }) => titleId)).size).toBe(namedCases.length);
    const rules = new Map(listed.map(({ slug }) => [slug, new Set(slug === 'sport' || slug === 'medical' ? recorded.titles : [])]));
    const found = categoryTitles(rules, imdbTitles(rows), { ...judged, corrections: [] });
    for (const { titleId, in: inside, out } of namedCases) {
      for (const slug of inside) expect(found.get(slug), slug).toContain(titleId);
      for (const slug of out) expect(found.get(slug), slug).not.toContain(titleId);
    }
  });

  it('are called out by name when one goes wrong', () => {
    const wrong = { ...judged, named: [...judged.named, { titleId: 'tt0208092', category: 'sport', verdict: 'about' as const, reason: '' }] };
    expect(disagreements(wrong, expectedOfNamed)).toEqual(['Snatch (tt0208092) is under sport']);
  });

  it('say nothing of a title that was not judged', () => {
    expect(disagreements({ covers: new Map(), named: [] }, expectedOfNamed)).toEqual([]);
  });
});

describe('the wording', () => {
  // Each title is judged again, and paid for again, when this changes. Change it here only if that is meant
  const paidFor = '3d50899c04217258d3a46d357082bee3ad492d7b3818695662d39b06833f4ef1';

  it('is the one the titles were judged by', () => {
    expect(categoriesHash).toBe(paidFor);
  });

  it('tells of the genres of IMDb, Wikidata and Wikipedia, and is the one the titles were judged by but for that', () => {
    const guides = [/\n\n"imdbGenres" is apart from those hints.*/, /\n\n"wikidataGenres" is what Wikidata calls the title, and "wikipediaCategories".*/];
    for (const guide of guides) expect(categoriesPrompt).toMatch(guide);
    const before = guides.reduce((text, guide) => text.replace(guide, ''), categoriesPrompt) + JSON.stringify(categoriesReplyFormat);
    expect(createHash('sha256').update(before).digest('hex')).toBe(paidFor);
  });
});

it('reads the names of a reply by number, once each', () => {
  const one = { category: 'sport', verdict: 'about' as const, reason: '' };
  expect(namedByNumber({ titles: [{ number: 2, categories: [one, one] }] }, 2)).toEqual(new Map([[2, [one]]]));
  for (const numbers of [[3], [0], [1, 1]]) {
    expect(() => namedByNumber({ titles: numbers.map((number) => ({ number, categories: [] })) }, 2)).toThrow('wrong or repeated');
  }
});

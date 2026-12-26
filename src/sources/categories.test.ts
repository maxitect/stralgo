import { describe, expect, it } from 'vitest';
import { listed } from '../engine/concepts.js';
import { categoriesInput, categoriesPrompt, categoriesReplyFormat, categoriesReplySchema } from './categories.js';
import { definitions } from './category-definitions.js';

describe('the definitions of the categories', () => {
  it('cover every concept and universe, and nothing else', () => {
    expect(Object.keys(definitions).sort()).toEqual(listed.map(({ slug }) => slug).sort());
  });

  it('stand in the prompt under their slugs', () => {
    for (const { slug } of listed) expect(categoriesPrompt).toContain(`${slug} (`);
    expect(categoriesPrompt).not.toContain('undefined');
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
  const facts = { name: 'Alex', year: 2001, type: 'film', genres: [], keywords: [], overview: null } as const;
  expect(JSON.parse(categoriesInput([facts, { ...facts, name: 'Sam' }]))).toMatchObject([
    { number: 1, name: 'Alex' },
    { number: 2, name: 'Sam' },
  ]);
});

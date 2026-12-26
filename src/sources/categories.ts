import { z } from 'zod';
import { listed } from '../engine/concepts.js';
import { definitions } from './category-definitions.js';

/** A title as the model sees it: public catalogue facts and nothing else. */
export type TitleFacts = {
  name: string;
  year: number | null;
  type: 'film' | 'series';
  genres: readonly string[];
  keywords: readonly string[];
  overview: string | null;
};

const slugs = listed.map(({ slug }) => slug);

// Haiku may change the capitals of an enum's value, so the schema that is sent and the one that parses differ
const replyOf = <Category extends z.ZodType<string, string>>(category: Category) =>
  z.object({
    titles: z.array(
      z.object({
        number: z.int(),
        categories: z.array(z.object({ category, reason: z.string(), verdict: z.enum(['about', 'unsure']) })),
      }),
    ),
  });

export const categoriesReplySchema = replyOf(z.string().toLowerCase().pipe(z.enum(slugs)));

// Structured outputs take no numeric limits, which `z.int()` writes, and need no `$schema`
const unsupported = new Set(['$schema', 'minimum', 'maximum']);
export const categoriesReplyFormat = {
  type: 'json_schema' as const,
  schema: z.record(z.string(), z.unknown()).parse(
    JSON.parse(
      JSON.stringify(z.toJSONSchema(replyOf(z.enum(slugs))), (key, value: unknown) =>
        unsupported.has(key) ? undefined : value,
      ),
    ),
  ),
};

export const categoriesPrompt = `You sort films and television series into categories for a recommendation engine.

A person answers "love it", "less of this" or "never show me this" about a category. A title belongs to a category when that person would expect the title to count: the title is about it, or is of that kind. It does not belong because the thing occurs in it.

You get titles with their year, type, genres, keywords and overview. The genres and keywords come from public databases and are often wrong, incidental or missing. Use them as hints. Where you know the title, trust what you know of it. Where you do not, judge by the overview.

For each title, go through the whole list and name every category it belongs to:
- Broad genres: name each one that a film guide would give the title, usually one to four.
- Themes, forms and universes: name each one that is central to it. Most titles have none to three. Do not leave out one that clearly applies because another is close to it: a gangster film is "crime" and "gangsters", a slasher is "horror", "gore" and often "serial-killers".
- Give a reason of at most twelve words that says what in the title makes it belong.
- Say "about" when it belongs. Say "unsure" only when you cannot tell, for lack of facts. Leave out what does not belong.

Answer for every title, under its number. A title that fits no category gets an empty list.

The categories:

${listed.map(({ slug, name }) => `${slug} (${name}): ${definitions[slug]}`).join('\n')}`;

/** The titles of one request, numbered from 1. */
export const categoriesInput = (titles: readonly TitleFacts[]) =>
  JSON.stringify(titles.map((title, index) => ({ number: index + 1, ...title })));

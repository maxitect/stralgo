import { createHash } from 'node:crypto';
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

/** `slugs`: the categories the title was judged for, which are not today's when the list has changed since. */
export const categoriesReplySchema = (slugs: readonly string[]) => replyOf(z.string().toLowerCase().pipe(z.enum(slugs)));
export type CategoriesReply = z.infer<ReturnType<typeof categoriesReplySchema>>;

// Structured outputs take no numeric limits, which `z.int()` writes, and need no `$schema`
const unsupported = new Set(['$schema', 'minimum', 'maximum']);
export const categoriesReplyFormat = {
  type: 'json_schema' as const,
  schema: z.record(z.string(), z.unknown()).parse(
    JSON.parse(
      JSON.stringify(z.toJSONSchema(replyOf(z.enum(listed.map(({ slug }) => slug)))), (key, value: unknown) =>
        unsupported.has(key) ? undefined : value,
      ),
    ),
  ),
};

export const categoriesPrompt = `You sort films and television series into categories for a recommendation engine.

A person answers "love it", "less of this" or "never show me this" about a category. A title belongs to a category when that person would expect the title to count: the title is about it, or is of that kind. It does not belong because the thing occurs in it.

You get titles with their year, type, genres, keywords and overview. The genres and keywords come from public databases and are often wrong, incidental or missing. Use them as hints. Where you know the title, trust what you know of it. Where you do not, judge by the overview.

Take the titles one at a time and give each the same care. For each, go through the whole list from start to end and name every category it belongs to:
- Broad genres: name each one that a film guide would give the title, usually one to four. A serious story is "drama" as well as "crime", "history" or "war".
- Themes, forms and universes: name each one that is central to it. Many titles have none, others four or five. Do not leave one out because another is close to it. A gangster film is "crime" and "gangsters", a slasher is "horror", "gore" and often "serial-killers", a detective series is "crime", "mystery", "police" and often "whodunnit".
- Leave out a category that only colours the title, or that fits one part, one figure or one season of it. A wrong category does harm: a person who never wants to see it would lose the title.
- Give a reason of at most twelve words that says what in the title makes it belong.
- Say "about" when it belongs. Say "unsure" only when you do not know the title and the facts do not tell. Leave out what does not belong.

Answer for every title, under its number. A title that fits no category gets an empty list.

The categories:

${listed.map(({ slug, name }) => `${slug} (${name}): ${definitions[slug]}`).join('\n')}`;

/**
 * What a reply names for each of the `size` titles that were asked about, by number. A title it leaves out is not in
 * the map. A number that was not asked about, or came twice, means that the reply cannot be trusted.
 */
export function namedByNumber(reply: CategoriesReply, size: number) {
  const found = new Map<number, { category: string; verdict: 'about' | 'unsure'; reason: string }[]>();
  for (const { number, categories } of reply.titles) {
    if (number < 1 || number > size || found.has(number)) throw new Error('The reply has a wrong or repeated number');
    found.set(number, [...new Map(categories.map((one) => [one.category, one])).values()]);
  }
  return found;
}

/** What a reply's text names, whoever ran the model. It throws unless the reply is whole and fits what was asked. */
export const readNamed = (text: string, categories: readonly string[], size: number) =>
  namedByNumber(categoriesReplySchema(categories).parse(JSON.parse(text)), size);

/** The titles of one request, numbered from 1. */
export const categoriesInput = (titles: readonly TitleFacts[]) =>
  JSON.stringify(titles.map((title, index) => ({ number: index + 1, ...title })));

/** The wording the titles are judged by. A change of it calls for a new judgement of every title. */
export const categoriesHash = createHash('sha256')
  .update(categoriesPrompt + JSON.stringify(categoriesReplyFormat))
  .digest('hex');

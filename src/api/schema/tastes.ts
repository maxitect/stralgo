import { z } from 'zod';
import { taste, tastesAskedAgain } from '../../db/schema/index.js';
import { conceptNames, parseEntityKey } from '../../engine/concepts.js';

export const tasteLists = ['people', 'concepts', 'studios', 'again'] as const;

export const tasteSearchQuerySchema = z
  .string()
  .max(100)
  // PostgreSQL takes no NUL in text
  .refine((text) => !text.includes('\0'))
  .default('');

/** A card's id: `p` and a person's id, or `c:` and the slug of a concept or universe or a studio's or channel's key. */
const subjectSchema = z.union([
  z
    .string()
    .regex(/^p\d{1,9}$/)
    .transform((id) => ({ personId: Number(id.slice(1)) })),
  z
    .string()
    .regex(/^c:/)
    .transform((id) => id.slice(2))
    .refine((slug) => conceptNames.has(slug) || parseEntityKey(slug) !== undefined)
    .transform((concept) => ({ concept })),
]);

/**
 * One answer about a person or a concept, or its undoing (`null`), with the time it was tapped on the phone. Undoing an
 * answer to what was asked about again puts back `earlier`, and any other leaves none.
 */
export const tasteAnswerSchema = z.object({
  subject: subjectSchema,
  answer: z.enum(taste.enumValues).nullable(),
  at: z.number().int().positive(),
  /** Every present level was on offer. A page from before them does not say so, and its answers are asked again. */
  everyLevel: z.boolean().default(false),
  earlier: z.enum(tastesAskedAgain).optional(),
});

export const tasteCardSchema = z.object({
  id: z.string(),
  name: z.string(),
  meta: z.string(),
  titles: z.array(z.string()),
  posters: z.array(z.url()),
  /** A person can put its titles right: a concept or a universe, whose titles are judged and not known. */
  correctable: z.boolean().optional(),
  /** In the list of answers and in a search alone. */
  answer: z.enum(taste.enumValues).optional(),
  /** In the list of those asked about again alone: the answer from before the present levels. */
  earlier: z.enum(tastesAskedAgain).optional(),
});

const listedSlug = z.string().refine((slug) => conceptNames.has(slug));

export const categoryTitlesQuerySchema = z.object({ category: listedSlug, q: tasteSearchQuerySchema });

/** The titles of a concept or universe, or those a search finds, each with where it stands. */
export const categoryTitlesSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    about: z.string(),
    poster: z.url(),
    belongs: z.boolean(),
    /** A person decided it, against what the title was sorted by. `fixed`: only the admin may change it. */
    corrected: z.boolean(),
    fixed: z.boolean(),
  }),
);

/** Whether a title belongs to a concept or universe, for everyone in the household. */
export const correctionSchema = z.object({
  category: listedSlug,
  title: z.string().regex(/^tt\d{7,}$/),
  belongs: z.boolean(),
});

/** What the viewer is told about concepts they answered that have left the list, until they have answered anew. */
export const tasteChangesSchema = z.array(z.string());

export const tasteQuestionsSchema = z.object({
  now: z.number(),
  answered: z.number(),
  questions: z.array(tasteCardSchema),
  /** In the list of those asked about again: how many wait beside those held and sent. */
  left: z.number().optional(),
});

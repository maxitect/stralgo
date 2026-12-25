import { z } from 'zod';
import { taste } from '../../db/schema/index.js';
import { conceptNames, parseEntityKey } from '../../engine/concepts.js';

export const tasteLists = ['people', 'concepts', 'studios'] as const;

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

/** One answer about a person or a concept, or its undoing (`null`), with the time it was tapped on the phone. */
export const tasteAnswerSchema = z.object({
  subject: subjectSchema,
  answer: z.enum(taste.enumValues).nullable(),
  at: z.number().int().positive(),
});

export const tasteCardSchema = z.object({
  id: z.string(),
  name: z.string(),
  meta: z.string(),
  titles: z.array(z.string()),
  posters: z.array(z.url()),
  /** In the list of answers and in a search alone. */
  answer: z.enum(taste.enumValues).optional(),
});

export const tasteQuestionsSchema = z.object({
  now: z.number(),
  answered: z.number(),
  questions: z.array(tasteCardSchema),
});

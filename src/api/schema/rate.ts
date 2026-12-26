import { z } from 'zod';
import { opinion } from '../../db/schema/index.js';

export const rateLists = ['discover', 'library'] as const;

export const rateSearchQuerySchema = z
  .string()
  .max(100)
  // PostgreSQL takes no NUL in text
  .refine((text) => !text.includes('\0'))
  .default('');

/** One answer, or its undoing (`null`), with the time it was tapped on the phone. */
export const rateAnswerSchema = z.object({
  title: z.string().regex(/^tt\d+$/),
  opinion: z.enum(opinion.enumValues).nullable(),
  at: z.number().int().positive(),
});

export const rateCardSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['movie', 'series']),
  year: z.string().optional(),
  genres: z.array(z.string()),
  poster: z.url(),
  /** Landscape, for a phone. Not every title has it. */
  art: z.url(),
  /** Only the seen answers apply. */
  played: z.boolean(),
  /** In the list of answers alone. */
  opinion: z.enum(opinion.enumValues).optional(),
  /** In a search alone: why it cannot be recommended. */
  note: z.string().optional(),
});

export const rateQuestionsSchema = z.object({
  /** The server's time, which the times of answers are counted from. */
  now: z.number(),
  answered: z.number(),
  questions: z.array(rateCardSchema),
});

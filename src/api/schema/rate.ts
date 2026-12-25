import { z } from 'zod';
import { opinion } from '../../db/schema/index.js';

export const rateLists = ['discover', 'library'] as const;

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
  /** Only the seen answers apply. */
  played: z.boolean(),
  /** In the list of answers alone. */
  opinion: z.enum(opinion.enumValues).optional(),
});

export const rateQuestionsSchema = z.object({
  /** The server's time, which the times of answers are counted from. */
  now: z.number(),
  answered: z.number(),
  questions: z.array(rateCardSchema),
});

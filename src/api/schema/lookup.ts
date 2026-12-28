import { z } from 'zod';
import { lookupSubject, opinion, taste } from '../../db/schema/index.js';

/** The search words go in a body, so that no address holds them. */
export const lookupSchema = z.object({
  subject: z.enum(lookupSubject.enumValues),
  query: z
    .string()
    .trim()
    .min(1)
    .max(100)
    // PostgreSQL takes no NUL in text
    .refine((text) => !text.includes('\0')),
});

export const lookupAnswerSchema = z.object({
  lookup: z.number().int().positive(),
  position: z.number().int().nonnegative(),
  answer: z.union([z.enum(opinion.enumValues), z.enum(taste.enumValues)]),
  /** When it was tapped, by the server's clock. */
  at: z.number().int().positive(),
});

export const startedSchema = z.object({ id: z.number() });

export const lookupReplySchema = z.object({
  state: z.enum(['searching', 'found', 'none', 'failed']),
  results: z.array(
    z.object({
      position: z.number(),
      name: z.string(),
      about: z.string(),
      image: z.url().optional(),
      /** Set when the catalogue holds it: it is answered like any other, under this id. */
      id: z.string().optional(),
      answer: z.string().optional(),
      note: z.string().optional(),
    }),
  ),
});

export const additionReplySchema = z.object({
  /** `waiting`: the scheduler has not got to it, and still will. */
  state: z.enum(['adding', 'waiting', 'added', 'no_imdb_id', 'gone', 'failed']),
  message: z.string(),
  /** Set where the title added is another entry's, which covers the one picked: it is to be opened. */
  title: z.object({ id: z.string(), answer: z.string().optional(), said: z.string() }).optional(),
});

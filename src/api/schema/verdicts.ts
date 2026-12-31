import { z } from 'zod';
import { verdict } from '../../db/schema/index.js';
import { SEEN_ANSWERS } from '../../engine/seen.js';
import { titleFactsSchema } from './title.js';

// The run a card came from and its title, so that a verdict kept on the phone still names its run. `v` marks the run of
// a comparison of versions (SPEC §9.7), whose cards say nothing of which side held them
const cardId = z.string().regex(/^v?[1-9]\d{0,8}:tt\d+$/);

/**
 * One verdict, or its undoing (`null`), with the time it was tapped on the phone. `seen` comes with how it was, and no
 * other verdict does.
 */
export const verdictAnswerSchema = z
  .object({
    card: cardId,
    verdict: z.enum(verdict.enumValues).nullable(),
    level: z.enum(SEEN_ANSWERS).optional(),
    at: z.number().int().positive().max(8.64e15),
  })
  .refine((answer) => (answer.verdict === 'seen') === (answer.level !== undefined));

/** What Stremio shows of the title, and nothing that says which row or place it has. */
export const verdictCardSchema = z.object({
  id: cardId,
  name: z.string(),
  type: z.enum(['movie', 'series']),
  year: z.string().optional(),
  genres: z.array(z.string()),
  /** Of the title alone, so that it says nothing of a side. */
  facts: titleFactsSchema,
  /** Not on a card of a comparison, where it would tell the side by its wording. */
  reason: z.string().optional(),
  poster: z.url(),
  /** Landscape, for a phone. Not every title has it. */
  art: z.url(),
});

export const verdictQuestionsSchema = z.object({
  /** The server's time, which the times of answers are counted from. */
  now: z.number(),
  answered: z.number(),
  questions: z.array(verdictCardSchema),
});

/** How many cards wait for the viewer, for the way in from _Watch_. */
export const verdictsLeftSchema = z.object({ left: z.number() });

export const verdictStatsSchema = z.object({
  /** The weeks that have verdicts, newest first, each named by its Monday. */
  weeks: z.array(
    z.object({
      week: z.string(),
      rows: z.array(
        z.object({
          rowId: z.string(),
          name: z.string(),
          verdicts: z.number(),
          yes: z.number(),
          unknown: z.number(),
          /** Already seen, which is neither for nor against the row. */
          seen: z.number(),
          /** The share of yes among the others, from 0 to 1; null where the verdicts are too few to give one. */
          share: z.number().nullable(),
        }),
      ),
    }),
  ),
});

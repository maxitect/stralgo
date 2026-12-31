import { z } from 'zod';
import { opinion } from '../../db/schema/index.js';
import { SEEN_ANSWERS } from '../../engine/seen.js';
import { searchGroupSchema, searchTextSchema } from './search.js';
import { titleFactsSchema } from './title.js';

export const rateLists = ['discover', 'library', 'again'] as const;

/**
 * One answer, or its undoing (`null`), with the time it was tapped on the phone. Undoing an answer to a title that was
 * asked about again puts back `earlier`, and any other leaves none.
 */
export const rateAnswerSchema = z.object({
  title: z.string().regex(/^tt\d+$/),
  opinion: z.enum(opinion.enumValues).nullable(),
  at: z.number().int().positive(),
  /** Every present level was on offer. A page from before them does not say so, and its answers are asked again. */
  everyLevel: z.boolean().default(false),
  earlier: z.enum(SEEN_ANSWERS).optional(),
  /** The card asked about a title behind a _never_. */
  check: z.boolean().optional(),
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
  facts: titleFactsSchema,
  /** Somebody of the household played it. */
  played: z.boolean(),
  /** Known besides their own answer to have seen it, so only the seen answers apply. */
  seen: z.boolean(),
  /** Played, and not by this viewer: who watched it, empty where nobody has said. */
  watchedBy: z.array(z.string()).optional(),
  /** Marked as seen by another service's history, with no play of theirs: they can say they did not watch it. */
  sourceMarked: z.boolean().optional(),
  /** Asked of this viewer, who has not answered: the others who rated it as seen, and not how. */
  ratedBy: z.array(z.string()).optional(),
  /** Marked as watched by hand and not answered: it comes first in Discover and last in the library list. */
  marked: z.boolean().optional(),
  /** What they said _never_ to, which keeps this title out of their rows: asked about to see whether that holds. */
  check: z.object({ id: z.string(), name: z.string() }).optional(),
  /** In the list of answers alone. */
  opinion: z.enum(opinion.enumValues).optional(),
  /** Who gave the answer for the viewer, where somebody did. */
  givenBy: z.string().optional(),
  /** In the list of those asked about again alone: the answer that stands until it is looked at. */
  earlier: z.enum(SEEN_ANSWERS).optional(),
  /** In a search, the list of answers and a title's own card: why it cannot be recommended. */
  note: z.string().optional(),
  /** In a search alone: the group it was found in. */
  group: searchGroupSchema.optional(),
});

/** What describes a title somebody is after. In the body, so that it stands in no address and no log. */
export const describedQuerySchema = z.object({ q: searchTextSchema });

/** Whether a title can be searched for by description, and by which service the words are read: null where not. */
export const describeServiceSchema = z.object({ service: z.string().nullable() });

/** A page asked about a title behind a _never_. */
export const rateCheckedSchema = rateAnswerSchema.pick({ title: true });

/** The reply to an answer. */
export const rateAnsweredSchema = z.object({
  answered: z.number(),
  /** Once the viewer has answered a title, what the others who have seen it said of it. */
  others: z.array(z.object({ name: z.string(), opinion: z.enum(SEEN_ANSWERS) })).optional(),
});

export const rateQuestionsSchema = z.object({
  /** The server's time, which the times of answers are counted from. */
  now: z.number(),
  answered: z.number(),
  questions: z.array(rateCardSchema),
  /** In the list of those asked about again: how many wait beside those held and sent. */
  left: z.number().optional(),
});

/** One title's card, for its own page. */
export const rateTitleSchema = z.object({
  /** The server's time, which the times of answers are counted from. */
  now: z.number(),
  card: rateCardSchema,
});

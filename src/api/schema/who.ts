import { z } from 'zod';
import { titleFactsSchema } from './title.js';

const titleId = z.string().regex(/^tt\d+$/);
const slugs = z.array(z.string()).min(1);

export const whoQuestionSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['movie', 'series']),
  year: z.string().optional(),
  genres: z.array(z.string()),
  facts: titleFactsSchema,
  poster: z.url(),
  /** The day it was last played, in the household's language. Null when it was only marked as watched. */
  played: z.string().nullable(),
  /** `who`: nobody has said who watched. `how`: the viewer did, and has not said how they liked it. */
  ask: z.enum(['who', 'how']),
  /** Viewers who rated it as seen, so watched it. Never every viewer. */
  known: z.array(z.string()),
  /** The viewer of the page has already rated it as seen, or skipped it. */
  rated: z.boolean(),
  /** How it was may be asked: a series is over for them, finished or left. */
  over: z.boolean(),
  /** A film that was stopped part way and left. */
  left: z.boolean(),
  /** Marked as watched in Stremio by hand, which says nothing of when. */
  marked: z.boolean(),
  /** The audience to highlight. `when` is null when there is nothing to go by, and then it is everyone. */
  guess: z.object({ viewers: z.array(z.string()), when: z.enum(['weekday_day', 'weekday_evening', 'weekend']).nullable() }),
});

export const whoSchema = z.object({
  /** The server's time, which the times of answers are counted from. */
  now: z.number(),
  /** How many questions one visit shows. */
  perVisit: z.number(),
  /** Every active viewer, in configuration order. */
  viewers: z.array(z.object({ slug: z.string(), name: z.string() })),
  /** The latest play first. */
  questions: z.array(whoQuestionSchema),
});

const answered = z.union([z.literal('nobody'), slugs]);
export const whoAnswerSchema = z.object({ title: titleId, viewers: answered });
export const whoUndoSchema = z.object({ title: titleId });
const stays = z.array(z.string()).optional();
/**
 * `saved` is false when somebody else had answered: `viewers` is then what they said, and empty is nobody. `stays`
 * names whose rating of a title that nobody watched is kept.
 */
export const whoSavedSchema = z.object({ saved: z.boolean(), viewers: z.array(z.string()), stays });

/** "I didn't watch this". `viewers` says who did, for a title where nobody else is left. */
export const notWatchedSchema = z.object({ title: titleId, viewers: answered.optional() });
/** `others` names who can have watched it, when that has to be said before anything changes. */
export const notWatchedReplySchema = z.object({
  others: z.array(z.object({ slug: z.string(), name: z.string() })).optional(),
  stays,
});

import { z } from 'zod';
import { taste, tasteOfferKind, tastesAskedAgain } from '../../db/schema/index.js';
import { conceptNames, parseEntityKey } from '../../engine/concepts.js';

export const tasteLists = ['people', 'concepts', 'studios', 'again'] as const;

export const tasteSearchQuerySchema = z
  .string()
  .max(100)
  // PostgreSQL takes no NUL in text
  .refine((text) => !text.includes('\0'))
  .default('');

const conceptSchema = z
  .string()
  .regex(/^c:/)
  .transform((id) => id.slice(2))
  .refine((slug) => conceptNames.has(slug) || parseEntityKey(slug) !== undefined)
  .transform((concept) => ({ concept }));

/** A card's id: `p` and a person's id, or `c:` and the slug of a concept or universe or the key of a studio, channel or keyword. */
const subjectSchema = z.union([
  z
    .string()
    .regex(/^p\d{1,9}$/)
    .transform((id) => ({ personId: Number(id.slice(1)) })),
  conceptSchema,
]);

/** To go on being asked about what one keeps turning down: said of an offer alone, and stored as no taste. */
export const KEEP_ASKING = 'keep';

/**
 * One answer about a person or a concept, or its undoing (`null`), with the time it was tapped on the phone. Undoing an
 * answer to what was asked about again puts back `earlier`, and any other leaves none.
 */
export const tasteAnswerSchema = z.object({
  subject: subjectSchema,
  answer: z.enum([...taste.enumValues, KEEP_ASKING]).nullable(),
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
  /** Of a person, their id on IMDb where one is known, and what they do, such as "Actor, Director". */
  imdbId: z.string().optional(),
  roles: z.string().optional(),
  /** Of a person known by face alone. The posters stand in where it does not load. */
  photo: z.url().optional(),
  /** A person can put its titles right: a concept or a universe, whose titles are judged and not known. */
  correctable: z.boolean().optional(),
  /** In the list of answers and in a search alone. */
  answer: z.enum(taste.enumValues).optional(),
  /** Who gave the answer for the viewer, where somebody did. */
  givenBy: z.string().optional(),
  /** In the list of those asked about again alone: the answer from before the present levels. */
  earlier: z.enum(tastesAskedAgain).optional(),
  /** What the viewer keeps turning down: `refused` of the `asked` titles, and how many titles a `never` keeps out. */
  offer: z.object({ refused: z.number(), asked: z.number(), keepsOut: z.number() }).optional(),
  /**
   * What they said _never_ to, and their answers speak against: they liked `liked` of its `seen` titles, and would watch
   * `wanted` more. The posters are of those.
   */
  doubt: z.object({ liked: z.number(), seen: z.number(), wanted: z.number() }).optional(),
});

/** What the viewer keeps turning down, or a _never_ they may think again about, for _Rate_: nothing where there is none, or it was told today. */
export const tasteOfferSchema = z.object({
  /** The server's time, which the time of the answer is counted from. */
  now: z.number(),
  card: tasteCardSchema.optional(),
});

/** One page showed an offer. */
export const tasteOfferedSchema = z.object({
  subject: subjectSchema,
  kind: z.enum(tasteOfferKind.enumValues).default('refused'),
  page: z.enum(['rate', 'tastes']),
});

/** What is said of a _never_ that is asked about again: it holds, or _less of this_, or it is taken back. */
export const neverAnswerSchema = z.object({
  subject: subjectSchema,
  answer: z.enum(['still', 'less', 'back']),
  /** The title it was asked by. Without one it was an offer. */
  title: z.string().regex(/^tt\d+$/).optional(),
});
export const neverUndoSchema = neverAnswerSchema.pick({ subject: true });

export const tasteQuestionsSchema = z.object({
  now: z.number(),
  answered: z.number(),
  questions: z.array(tasteCardSchema),
  /** In the list of those asked about again: how many wait beside those held and sent. */
  left: z.number().optional(),
});

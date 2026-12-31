import { z } from 'zod';
import { searchTextSchema } from './search.js';

/** Whether a title is in a category, and who says so (SPEC §8.3). */
export const categoryPlaceSchema = z.object({
  belongs: z.boolean(),
  by: z.enum(['person', 'imdb', 'model', 'rules', 'others']),
  /** The same in words. */
  says: z.string(),
  /** Somebody else put it right, so that only the admin may change it. */
  fixed: z.boolean(),
});

const categoryTitleSchema = z.object({
  id: z.string(),
  name: z.string(),
  about: z.string(),
  poster: z.url(),
  /** Absent of a person, studio or channel: those titles are known, and there is nothing to put right. */
  place: categoryPlaceSchema.optional(),
});

/** One genre, concept, universe, person, studio or channel with its titles, the best known first, from a place in them on. */
export const categoryPageSchema = z.object({
  /** The id of its card in `Tastes`, to answer it by. */
  subject: z.string(),
  name: z.string(),
  about: z.string(),
  /** Of a person, their id on IMDb and what they do, where known. */
  imdbId: z.string().optional(),
  roles: z.string().optional(),
  correctable: z.boolean(),
  /** What it is worked out from, where nobody was asked about it by itself. */
  madeOf: z.object({ categories: z.array(z.object({ key: z.string(), name: z.string() })), country: z.string() }).optional(),
  /** What puts a title in it, where that is its original language. */
  spoken: z.string().optional(),
  total: z.number(),
  titles: z.array(categoryTitleSchema),
  /** What people put right in it, the latest first. */
  corrected: z.array(categoryTitleSchema),
});
export const categoryPageQuerySchema = z.object({ from: z.coerce.number().int().min(0).default(0) });

/** What a search finds in a category, and for one that can be put right, what it finds in the rest of the catalogue. */
export const categorySearchSchema = z.object({
  titles: z.array(categoryTitleSchema),
  others: z.array(categoryTitleSchema),
  /** Found only by forgiving a typo. */
  close: z.boolean(),
});
export const categorySearchQuerySchema = z.object({ q: searchTextSchema });

/** Whether a title belongs, for everyone in the household, or with `null` that what somebody said of it is taken back. */
export const correctionSchema = z.object({
  title: z.string().regex(/^tt\d{7,}$/),
  belongs: z.boolean().nullable(),
});

/** Every category a title can be put in, each with where the title stands. */
export const titleCategoriesSchema = z.array(z.object({ key: z.string(), name: z.string(), place: categoryPlaceSchema }));

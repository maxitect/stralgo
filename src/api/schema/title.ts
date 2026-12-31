import { z } from 'zod';

/** A person a card names, with their id on IMDb where one is known. */
const namedPersonSchema = z.object({ name: z.string(), imdbId: z.string().optional() });

/** What is stored about a title beside its name, year and genres (SPEC §8.3). A fact that is not stored is left out. */
export const titleFactsSchema = z.object({
  rating: z.number().optional(),
  votes: z.number().optional(),
  /** A film's running time, in minutes. */
  runtime: z.number().optional(),
  /** A series' seasons, the specials aside. */
  seasons: z.number().optional(),
  /** The directors of a film, or the creators of a series. */
  makers: z.array(namedPersonSchema),
  /** The first three of the cast. */
  cast: z.array(namedPersonSchema),
});

/** A title to anybody: with no viewer there is no answer to show. */
export const titleSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['movie', 'series']),
  year: z.string().optional(),
  genres: z.array(z.string()),
  poster: z.url(),
  art: z.url(),
  facts: titleFactsSchema,
});

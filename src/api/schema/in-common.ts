import { z } from 'zod';
import { PAIR_GROUPS } from '../../engine/in-common.js';

const viewerSchema = z.object({ slug: z.string(), name: z.string() });

export const inCommonQuerySchema = z.object({ first: z.string().optional(), second: z.string().optional() });

export const inCommonSchema = z.object({
  viewers: z.array(viewerSchema),
  /** The two compared. */
  pair: z.tuple([viewerSchema, viewerSchema]),
  /** The titles both answered. */
  answered: z.number(),
  /** Of those, how many answers of the first the second gave for them, and the other way round (SPEC §8.3). */
  given: z.tuple([z.number(), z.number()]),
  groups: z.array(
    z.object({
      key: z.enum(PAIR_GROUPS).exclude(['rest']),
      titles: z.array(z.object({ id: z.string(), name: z.string(), poster: z.url() })),
      /** Common here beside everything the two rated. Empty where the group is too small to say. */
      genres: z.array(z.string()),
      people: z.array(z.string()),
    }),
  ),
});

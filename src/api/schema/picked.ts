import { z } from 'zod';

/** The household's own row (SPEC §8.3). */
export const pickedSchema = z.object({
  /** The row's name. */
  name: z.string(),
  /** Off: the admin has switched the row off, so the TV does not have it. */
  on: z.boolean(),
  /** The title added last first. */
  items: z.array(
    z.object({
      titleId: z.string(),
      name: z.string(),
      type: z.enum(['movie', 'series']),
      year: z.string().optional(),
      poster: z.url(),
      /** Who added it, where that account is still there. */
      addedBy: z.string().optional(),
    }),
  ),
});

export const pickSchema = z.strictObject({ title: z.string().regex(/^tt\d+$/), on: z.boolean() });

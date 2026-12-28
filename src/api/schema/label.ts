import { z } from 'zod';

/**
 * The audience of one title, or `nobody`, and whether it was seen before Stremio. Without `viewers` a labelled title keeps the
 * audience it has, and only the box is saved.
 */
export function labelSchema(slugs: string[]) {
  return z.strictObject({
    title: z.string().regex(/^tt\d+$/),
    viewers: z
      .union([
        z.literal('nobody'),
        z
          .array(z.enum(slugs))
          .min(1)
          .transform((chosen) => [...new Set(chosen)]),
      ])
      .optional(),
    seen: z.boolean().default(false),
  });
}

const entrySchema = z.object({
  titleId: z.string(),
  name: z.string(),
  type: z.string(),
  year: z.string().nullable(),
  rating: z.number().optional(),
  poster: z.url(),
  /** The engagement kind in plain words. */
  engagement: z.string(),
  lastWatched: z.string().nullable(),
  /** The viewers' slugs: the guess, or for a labelled title its audience, empty where nobody watched it. */
  audience: z.array(z.string()),
  /** Never played, or only looked at. */
  unplayed: z.boolean(),
  /** Where nobody watched it, the viewers whose rating of it as seen stays. */
  stays: z.array(z.string()),
  seen: z.boolean(),
});

export const labelPageSchema = z.object({
  viewers: z.array(z.object({ slug: z.string(), name: z.string() })),
  unlabelled: z.array(entrySchema),
  labelled: z.array(entrySchema),
});

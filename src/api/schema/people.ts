import { z } from 'zod';

const viewerSchema = z.object({ slug: z.string(), name: z.string() });

export const peopleSchema = z.object({
  /** The viewers whose tastes page the caller may open. */
  viewers: z.array(viewerSchema),
  learned: z.array(
    z.object({
      viewer: viewerSchema,
      people: z.array(z.object({
        name: z.string(),
        imdbId: z.string().optional(),
        roles: z.string().optional(),
        count: z.number(),
        titles: z.array(z.string()),
      })),
    }),
  ),
});

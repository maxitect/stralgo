import { z } from 'zod';

export const rowsPageSchema = z.object({
  /** Nothing before the first rebuild. */
  run: z
    .object({
      when: z.string(),
      rows: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          /** The row is in order of likeness to one title, and its figure compares with no other row's. */
          anchored: z.boolean(),
          items: z.array(
            z.object({
              rank: z.number(),
              titleId: z.string(),
              name: z.string(),
              rating: z.number().optional(),
              poster: z.url(),
              reason: z.string(),
              score: z.number().nullable(),
              /** The score's breakdown, whatever parts the run stores. */
              parts: z.array(z.object({ name: z.string(), value: z.union([z.number(), z.boolean()]).nullable() })),
            }),
          ),
        }),
      ),
      /** Picks the median rule kept out of the picks row. */
      offTaste: z.array(z.string()),
    })
    .nullable(),
});

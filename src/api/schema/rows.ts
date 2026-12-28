import { z } from 'zod';

/** The rows of the latest run that serve the caller: titles alone, with no reason and no score. */
const rowSchema = z.object({
  id: z.string(),
  title: z.string(),
  items: z.array(z.object({ titleId: z.string(), name: z.string(), poster: z.url() })),
});

export const rowsPageSchema = z.object({
  /** The household's own row, which stands first. Nothing where it is empty or off. */
  picked: rowSchema.nullable(),
  /** Nothing before the first rebuild. */
  run: z
    .object({
      when: z.string(),
      rows: z.array(rowSchema),
      /** Picks the median rule kept out of the picks row. The admin's alone: empty for a member. */
      offTaste: z.array(z.string()),
    })
    .nullable(),
});

/** Why the latest run holds one title, as far as the caller may know. */
export const titlePlaceSchema = z.object({
  /** The row that was asked about, or the first that holds the title. Nothing where no row of the caller's does. */
  place: z
    .object({
      row: z.string(),
      /** The slug of the viewer whose own row it is. A shared row has none. */
      viewer: z.string().optional(),
      rank: z.number(),
      reason: z.string(),
      /** The admin's alone. */
      breakdown: z
        .object({
          /** The row is in order of likeness to one title, and its figure compares with no other row's. */
          anchored: z.boolean(),
          score: z.number().nullable(),
          /** Whatever parts the run stores. */
          parts: z.array(z.object({ name: z.string(), value: z.union([z.number(), z.boolean()]).nullable() })),
        })
        .optional(),
    })
    .nullable(),
});

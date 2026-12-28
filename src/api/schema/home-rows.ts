import { z } from 'zod';

const titleSchema = z.object({ titleId: z.string(), name: z.string(), poster: z.url() });

export const homeRowsPageSchema = z.object({
  /** Every row there can be, in the order of the home board. */
  rows: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      on: z.boolean(),
      /** A favourite's row. */
      favourite: z.boolean(),
      /** The first titles it holds now. */
      titles: z.array(titleSchema),
      /** Why it cannot be turned on, or shows nothing though it is. */
      why: z.string().optional(),
    }),
  ),
  /** What Stremio has to be upgraded for, by the rows' titles. */
  upgrade: z.object({
    needed: z.boolean(),
    lacks: z.array(z.string()),
    renamed: z.array(z.string()),
    reordered: z.boolean(),
  }),
});

export const homeRowChangeSchema = z.discriminatedUnion('change', [
  z.strictObject({ change: z.literal('show'), id: z.string(), on: z.boolean() }),
  z.strictObject({ change: z.literal('move'), id: z.string(), by: z.union([z.literal(-1), z.literal(1)]) }),
  /** The addon was upgraded in Stremio. */
  z.strictObject({ change: z.literal('installed') }),
]);

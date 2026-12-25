import { z } from 'zod';

const tallySchema = z.object({ started: z.number(), shownFirst: z.number(), reached: z.boolean() });

export const statsPageSchema = z.object({
  /** The last four weeks together. */
  trailing: tallySchema,
  /** The last weeks, newest first, each named by its Monday. */
  weeks: z.array(tallySchema.extend({ week: z.string() })),
  /** A line per served row, with a figure for each of `weeks`. */
  rows: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      cells: z.array(z.object({ shown: z.number(), opened: z.number() }).nullable()),
    }),
  ),
});

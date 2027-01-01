import { z } from 'zod';

/** The paired TVs (SPEC §8.3). */
export const tvsSchema = z.object({
  /** Whether TVs can be paired here: a call to one goes into the home the server stands in, the first household's. */
  offered: z.boolean(),
  tvs: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      /** For the admin alone, as is what a trial showed: whether Stremio opens a title there. Null: not tried. */
      address: z.string().optional(),
      opensTitles: z.boolean().nullable().optional(),
      /** Whether it was paired with TLS. Without, its key goes over the network in the clear. */
      encrypted: z.boolean().optional(),
    }),
  ),
});

const id = z.int().positive();
const name = z.string().trim().min(1).max(60);

export const pairSchema = z.strictObject({ address: z.string().trim().max(45), name });
/** `asking`: the TV shows its question. `refused`: somebody said no there. `unanswered`: nobody said anything. */
export const pairingSchema = z.object({ state: z.enum(['asking', 'paired', 'refused', 'unanswered', 'unreached']) });

export const tvSchema = z.strictObject({ tv: id });
export const renameSchema = z.strictObject({ tv: id, name });
export const sawSchema = z.strictObject({ tv: id, title: z.boolean() });
export const openSchema = z.strictObject({ tv: id, title: z.string().regex(/^tt\d+$/) });

/**
 * How far it got. `unpaired`: the TV no longer knows this server, or is not the one that was paired. `missing`: Stremio
 * did not open. `app`: Stremio opened, and not at the title. `title`: the TV took the title, and does not say what
 * Stremio made of it.
 */
const reached = z.enum(['unreached', 'unpaired', 'missing', 'app', 'title']);

export const openedSchema = z.object({
  state: reached,
  /** Whether Stremio is known to open titles there. */
  sure: z.boolean(),
  /** The row the title was put first in, where that helps to find it. */
  row: z.string().optional(),
});

export const triedSchema = z.object({
  state: reached,
  /** The title that was sent. */
  title: z.string(),
  /** Stremio's app on that TV. */
  app: z.string().optional(),
  /** What the TV gave as its reason. */
  said: z.string().optional(),
});

import { z } from 'zod';

const point = z.strictObject({ point: z.string(), titles: z.array(z.string()) });

/**
 * The shape of a refreshed dossier (SPEC §7.4). Titles are the references of the input, so none can be invented. No
 * length is set here: structured outputs take none, and the job checks each.
 */
export const dossierReplySchema = z.strictObject({
  basis: z.string(),
  works: z.array(point),
  fails: z.array(point),
  exceptions: z.array(point),
  guesses: z.array(point),
  change: z.string(),
});

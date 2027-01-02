import { z } from 'zod';
import { params } from '../../engine/params.js';
import { timezone } from '../../settings-fields.js';
import { plainName, sharingSchema } from './settings.js';

/** What an invited household's people are told before anything else (SPEC §8.3). */
export const welcomeSchema = z.object({
  /** Read before, and open again to be looked up. */
  told: z.boolean(),
  isAdmin: z.boolean(),
  /** What its admin is asked once, before there is anybody in it. Null for everybody after. */
  ask: z
    .object({
      country: z.string(),
      /** What to say to somebody who lives elsewhere. */
      elsewhere: z.string(),
      language: z.string(),
      zones: z.array(z.string()),
      most: z.number(),
    })
    .nullable(),
  /** Null where there is nobody to share with. */
  sharing: sharingSchema.nullable(),
});

const names = z
  .array(plainName)
  .min(1, { error: 'must have one name at least' })
  .max(params.household_viewers, { error: `must be ${params.household_viewers} people at most` })
  .refine((list) => new Set(list.map((one) => one.toLowerCase())).size === list.length, { error: 'must each be another name' });

export const welcomeSaveSchema = z.strictObject({
  shares: z.boolean().optional(),
  /** The caller's own name first. */
  viewers: names.optional(),
  timezone: timezone.optional(),
});

export const viewerChangeSchema = z.discriminatedUnion('change', [
  z.strictObject({ change: z.literal('add'), name: plainName }),
  z.strictObject({ change: z.literal('remove'), slug: z.string() }),
]);

/** Where an addon is installed from. It holds the token, and is shown this once. */
export const addonSchema = z.object({ url: z.string() });
export const addonAskSchema = z.strictObject({ again: z.boolean() });

export const exportAskSchema = z.strictObject({ password: z.string() });
/** `name` is the household's, typed by whoever removes it. */
export const leaveSchema = exportAskSchema.extend({ name: z.string() });

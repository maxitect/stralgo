import { z } from 'zod';
import { MAX_PASSWORD } from '../../auth/limits.js';

/** A connection under way, told only to the session that began it. It holds the code, never the key. */
export const attemptSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('waiting'), code: z.string(), link: z.url() }),
  /** The approved account's library holds little of the stored one. `shared` of `stored` titles came from it. */
  z.object({ state: z.literal('another'), shared: z.number(), stored: z.number() }),
]);

export const stremioSchema = z.object({
  /** When Stremio was connected in the app. */
  connected: z.string().nullable(),
  /** Whether `STREMIO_AUTH_KEY` is set. A connection made in the app goes before it. */
  environment: z.boolean(),
  /** The connected key cannot be decrypted: `AUTH_SECRET` changed. */
  unreadable: z.boolean(),
  /** What the first jobs may cost, which start by themselves once connected. `null` once there are rows. */
  firstJobsCost: z.string().nullable(),
  attempt: attemptSchema.nullable(),
});

export const checkSchema = z.object({ state: z.enum(['waiting', 'another', 'connected']) });

export const passwordSchema = z.object({ password: z.string().max(MAX_PASSWORD) });

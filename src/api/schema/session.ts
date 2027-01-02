import { z } from 'zod';

/** A viewer whose pages the caller may open. `colour` is their place in the configuration, from 1. */
const viewerSchema = z.object({
  slug: z.string(),
  name: z.string(),
  colour: z.number(),
  /** Another person with an account of their own, who lets the admin answer for them. */
  account: z.literal(true).optional(),
});

export const sessionSchema = z.object({
  username: z.string(),
  isAdmin: z.boolean(),
  /** The caller's own viewer, if they are one. */
  viewer: z.string().nullable(),
  viewers: z.array(viewerSchema),
  /** For the admin alone: the names of the viewers whose account does not let them be answered for. */
  closed: z.array(z.string()).optional(),
  /** Two viewers or more, so there is something to label. */
  labelled: z.boolean(),
  /** Whether the caller lets the admin answer for them. Absent where there is no such switch. */
  letsAdmin: z.boolean().optional(),
  /** Results of the household's tests have somewhere to go (SPEC §9.8), so every member has that one part of _Settings_. */
  sharer: z.literal(true).optional(),
  /**
   * For an invited household alone: what an answer that waits on a phone is kept with, since two households may have
   * viewers of one slug. It is no number, which would count the households.
   */
  household: z.string().optional(),
});

export const letAdminSchema = z.object({ allow: z.boolean() });

export const summarySchema = z.object({
  rated: z.number(),
  tastes: z.number(),
  /** The genres to answer because the list has changed and an earlier answer no longer counts. */
  tastesToAnswer: z.number(),
  /** The day the viewer's dossier was last written, in the household's language. */
  dossier: z.string().nullable(),
});

export const householdSchema = z.object({ library: z.number(), labelledByHand: z.number(), queued: z.number() });

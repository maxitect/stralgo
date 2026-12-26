import { z } from 'zod';

/** A viewer whose pages the caller may open. `colour` is their place in the configuration, from 1. */
const viewerSchema = z.object({ slug: z.string(), name: z.string(), colour: z.number() });

export const sessionSchema = z.object({
  username: z.string(),
  isAdmin: z.boolean(),
  /** The caller's own viewer, if they are one. */
  viewer: z.string().nullable(),
  viewers: z.array(viewerSchema),
  /** Two viewers or more, so there is something to label. */
  labelled: z.boolean(),
});

export const summarySchema = z.object({
  rated: z.number(),
  tastes: z.number(),
  /** The genres to answer because the list has changed and an earlier answer no longer counts. */
  tastesToAnswer: z.number(),
  /** The day the viewer's dossier was last written, in the household's language. */
  dossier: z.string().nullable(),
});

export const householdSchema = z.object({ library: z.number(), labelledByHand: z.number(), queued: z.number() });

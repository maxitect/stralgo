import { z } from 'zod';
import { titleType } from '../db/schema/index.js';

export const manifestSchema = z.strictObject({
  id: z.string().min(1),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  name: z.string().min(1),
  description: z.string().min(1),
  resources: z.tuple([
    z.literal('catalog'),
    z.strictObject({
      name: z.literal('player'),
      types: z.array(z.enum(titleType.enumValues)),
      idPrefixes: z.array(z.string()),
    }),
  ]),
  types: z.array(z.enum(titleType.enumValues)),
  catalogs: z.array(
    z.strictObject({
      type: z.enum(titleType.enumValues),
      id: z.string().min(1),
      name: z.string().min(1),
      extra: z.array(z.strictObject({ name: z.literal('skip') })),
    }),
  ),
});

// SPEC §8.2
export const metaPreviewSchema = z.strictObject({
  id: z.string().regex(/^tt\d+$/),
  type: z.enum(titleType.enumValues),
  name: z.string(),
  poster: z.url(),
  // Left out where there is no reason to give, so that a client shows the title's own
  description: z.string().optional(),
  releaseInfo: z.string().optional(),
  imdbRating: z.string().optional(),
});

import { z } from 'zod';
import { titleType } from '../db/schema/index.js';

// SPEC §11 D9: a mixed catalog is declared as `movie`, and each meta carries its own type
export const CATALOG_TYPE = 'movie';

export const manifestSchema = z.strictObject({
  id: z.string().min(1),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  name: z.string().min(1),
  description: z.string().min(1),
  resources: z.tuple([z.literal('catalog')]),
  types: z.array(z.enum(titleType.enumValues)),
  catalogs: z.array(
    z.strictObject({
      type: z.literal(CATALOG_TYPE),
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
  description: z.string(),
  releaseInfo: z.string().optional(),
  imdbRating: z.string().optional(),
});

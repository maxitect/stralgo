import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { titleType } from '../db/schema/index.js';
import { householdRows } from './rows.js';
import { CATALOG_TYPE, manifestSchema } from './schemas.js';

export function buildManifest(config: z.infer<typeof configSchema>): z.infer<typeof manifestSchema> {
  return manifestSchema.parse({
    ...config.addon,
    version: '0.1.0',
    description: "Recommendations from your household's watch history",
    resources: ['catalog'],
    types: [...titleType.enumValues],
    catalogs: householdRows(config).map(({ id, name }) => ({ type: CATALOG_TYPE, id, name, extra: [{ name: 'skip' }] })),
  });
}

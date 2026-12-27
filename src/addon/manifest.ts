import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { titleType } from '../db/schema/index.js';
import { householdRows } from './rows.js';
import { manifestSchema } from './schemas.js';

export function buildManifest(config: z.infer<typeof configSchema>): z.infer<typeof manifestSchema> {
  return manifestSchema.parse({
    ...config.addon,
    version: '0.3.0',
    description: "Recommendations from your household's watch history",
    resources: ['catalog', { name: 'player', types: [...titleType.enumValues], idPrefixes: ['tt'] }],
    types: [...titleType.enumValues],
    catalogs: householdRows(config).map(({ type, id, name }) => ({ type, id, name, extra: [{ name: 'skip' }] })),
  });
}

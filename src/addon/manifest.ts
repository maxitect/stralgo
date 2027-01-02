import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { titleType } from '../db/schema/index.js';
import { VERSION } from '../version.js';
import { type BoardRow, householdRows } from './rows.js';
import { manifestSchema } from './schemas.js';

/** `rows` are those that are on, in their order (SPEC §8.2). */
export function buildManifest(
  config: z.infer<typeof configSchema>,
  rows: readonly Pick<BoardRow, 'id' | 'type' | 'name'>[] = householdRows(config),
): z.infer<typeof manifestSchema> {
  return manifestSchema.parse({
    ...config.addon,
    version: VERSION,
    description: "Recommendations from your household's watch history",
    resources: ['catalog', { name: 'player', types: [...titleType.enumValues], idPrefixes: ['tt'] }],
    types: [...titleType.enumValues],
    catalogs: rows.map(({ type, id, name }) => ({ type, id, name, extra: [{ name: 'skip' }] })),
  });
}

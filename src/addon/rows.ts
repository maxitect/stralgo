import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { titleType } from '../db/schema/index.js';

/** A split row's id for one title type (SPEC §2.3). */
export const splitRowId = (id: string, type: (typeof titleType.enumValues)[number]) => `${id}-${type}`;

// Films first. Both share one name, because Stremio adds the type to the name it shows
const split = (id: string, name: string, applies: boolean) =>
  titleType.enumValues.map((type) => ({ id: splitRowId(id, type), type, name, applies }));

/** The rows this household sees, in home-board order (SPEC §2.3). */
export function householdRows({ viewers, rows }: Pick<z.infer<typeof configSchema>, 'viewers' | 'rows'>) {
  const single = viewers.length === 1;
  return [
    ...split('for-us', rows.shared, !single),
    ...viewers.flatMap(({ slug, name }) =>
      split(
        `for-${slug}`,
        (single ? rows.single : rows.viewer).replaceAll('{name}', () => name),
        // Until the engine writes a row per viewer, only a lone viewer's row holds anything
        single,
      ),
    ),
  ].filter((row) => row.applies);
}

import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { titleType } from '../db/schema/index.js';
import { splitRowId } from '../engine/rows.js';

// Films first. Both share one name, because Stremio adds the type to the name it shows
const split = (id: string, name: string) => titleType.enumValues.map((type) => ({ id: splitRowId(id, type), type, name }));

/** The rows this household sees, in home-board order (SPEC §2.3). */
export function householdRows({ viewers, rows }: Pick<z.infer<typeof configSchema>, 'viewers' | 'rows'>) {
  const single = viewers.length === 1;
  return [
    ...(single ? [] : split('for-us', rows.shared)),
    ...viewers.flatMap(({ slug, name }) =>
      split(`for-${slug}`, (single ? rows.single : rows.viewer).replaceAll('{name}', () => name)),
    ),
    // It holds films and series, and a catalog declares one type
    { id: 'because', type: 'movie' as const, name: rows.because },
  ];
}

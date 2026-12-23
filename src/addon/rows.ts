import type { z } from 'zod';
import type { configSchema } from '../config.js';

/** The rows this household sees, in home-board order (SPEC §2.3). */
export function householdRows({ viewers, rows }: Pick<z.infer<typeof configSchema>, 'viewers' | 'rows'>) {
  const single = viewers.length === 1;
  return [
    { id: 'for-us', name: rows.shared, applies: !single },
    ...viewers.map(({ slug, name }) => ({
      id: `for-${slug}`,
      name: (single ? rows.single : rows.viewer).replaceAll('{name}', () => name),
      // Until the engine writes a row per viewer, only a lone viewer's row holds anything
      applies: single,
    })),
  ].filter((row) => row.applies);
}

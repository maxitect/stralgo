import { z } from 'zod';
import type { configSchema } from '../config.js';

// Text the database can hold, on one line: no control characters or line breaks
const line = z.string().min(1).regex(/^[^\p{Cc}\u2028\u2029]*$/u, { error: 'must be one line' });

/** The curator's output (SPEC §7.2 step 3). `us` is an audience only in a household of two or more. */
export function curatorOutputSchema(
  viewers: readonly Pick<z.infer<typeof configSchema>['viewers'][number], 'slug'>[],
) {
  const slugs = viewers.map((viewer) => viewer.slug);
  const audience = z.enum(slugs.length > 1 ? ['us', ...slugs] : slugs);
  return z.strictObject({
    picks: z
      .array(
        z.strictObject({
          title: line,
          year: z.int32(),
          type: z.enum(['movie', 'series']),
          audience,
          reason: line.max(140),
          sources: z.array(line.pipe(z.url({ protocol: /^https?$/ }))),
        }),
      )
      .min(12)
      .max(18),
    dossier_updates: z
      .array(z.strictObject({ subject: audience, body: z.string().min(1), note: line }))
      .optional(),
  });
}

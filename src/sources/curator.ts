import { z } from 'zod';
import type { configSchema } from '../config.js';
import { params } from '../engine/params.js';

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
    // One new version for a subject at most, within the caps of SPEC §7.4
    dossier_updates: z
      .array(
        z.strictObject({
          subject: audience,
          // Line breaks are part of a dossier; NUL is what the database cannot hold
          body: z.string().min(1).max(params.dossier_max_chars).regex(/^[^\0]*$/),
          note: line.max(params.dossier_note_max_chars),
        }),
      )
      .refine((updates) => new Set(updates.map((update) => update.subject)).size === updates.length, {
        error: 'one update per subject',
      })
      .optional(),
  });
}

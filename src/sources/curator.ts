import { z } from 'zod';
import type { configSchema } from '../config.js';
import { params } from '../engine/params.js';

const MAX_TITLE_CHARS = 300;
const MAX_SOURCES = 10;
// Postgres refuses an index entry near 2,700 bytes, and a URL is part of its row's key
const MAX_URL_BYTES = 2000;

// Something a reader sees: not only spaces, controls and formatting marks
const visible = /[\p{L}\p{N}\p{P}\p{S}]/u;

// Text the database can hold and a page can show in the order written, on one line
const line = z
  .string()
  .regex(/^[^\p{Cc}\p{Bidi_Control}\u2028\u2029]*$/u, { error: 'must be one line with no control characters' })
  .regex(visible, { error: 'must hold a visible character' });

const source = line
  .pipe(z.url({ protocol: /^https?$/ }))
  .refine((url) => Buffer.byteLength(url) <= MAX_URL_BYTES, { error: 'too long' })
  .refine(
    (url) => {
      const parsed = URL.parse(url);
      return parsed !== null && !parsed.username && !parsed.password;
    },
    { error: 'must hold no user name or password' },
  );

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
          title: line.max(MAX_TITLE_CHARS),
          year: z.int32(),
          type: z.enum(['movie', 'series']),
          audience,
          reason: line.max(140),
          sources: z.array(source).min(1).max(MAX_SOURCES),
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
          body: z
            .string()
            .max(params.dossier_max_chars)
            .regex(/^[^\0]*$/)
            .regex(visible, { error: 'must hold a visible character' }),
          note: line.max(params.dossier_note_max_chars),
        }),
      )
      .refine((updates) => new Set(updates.map((update) => update.subject)).size === updates.length, {
        error: 'one update per subject',
      })
      .optional(),
  });
}

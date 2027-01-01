import { z } from 'zod';
import type { configSchema } from '../config.js';
import { params } from '../engine/params.js';

const MAX_TITLE_CHARS = 300;
const MAX_SOURCES = 10;
// 18 for the shared row, and beside them as many as one viewer's two rows take (SPEC §7.2 step 3)
const MAX_PICKS = 18 + 2 * params.own_row_picks;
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

type Viewers = readonly Pick<z.infer<typeof configSchema>['viewers'][number], 'slug'>[];

/** `us` is an audience only in a household of two or more. */
function audienceSchema(viewers: Viewers) {
  const slugs = viewers.map((viewer) => viewer.slug);
  return z.enum(slugs.length > 1 ? ['us', ...slugs] : slugs);
}

const pickSchema = (viewers: Viewers) =>
  z.strictObject({
    title: line.max(MAX_TITLE_CHARS),
    year: z.int32(),
    type: z.enum(['movie', 'series']),
    audience: audienceSchema(viewers),
    reason: line.max(140),
    sources: z.array(source).min(1).max(MAX_SOURCES),
  });

/** The picks that replace rejected or older ones, maybe none (SPEC §7.2 step 2). Anything beside them is left out. */
export const curatorReplacementSchema = (viewers: Viewers) =>
  z.object({ picks: z.array(pickSchema(viewers)).max(MAX_PICKS) });

/** The curator's output (SPEC §7.2 step 3). */
export function curatorOutputSchema(viewers: Viewers) {
  const audience = audienceSchema(viewers);
  return z.strictObject({
    picks: z.array(pickSchema(viewers)).min(12).max(MAX_PICKS),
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

import { z } from 'zod';
import { params } from '../../engine/params.js';

const note = z
  .string()
  .default('')
  .transform((text) => text.replace(/\s+/g, ' ').trim())
  .pipe(z.string().max(params.dossier_note_max_chars));

// A textarea sends CRLF, and counts it as one character
export const bodyText = z.string().transform((text) => text.replace(/\r\n?/g, '\n').trim());

export const dossierEditSchema = z.object({
  // Empty for the shared dossier
  viewer: z.string(),
  // The version the edit started from
  base: z.number().int().positive(),
  body: bodyText,
  // Left out, the notes stay as they were
  notes: bodyText.optional(),
  note,
});

export const dossierRefreshSchema = z.object({ viewer: z.string() });

export const dossierSavedSchema = z.object({
  /** The version another save wrote while this one was being edited. */
  missed: z.number().nullable(),
});

export const dossierPageSchema = z.object({
  refresh: z.enum(['on', 'off', 'no key']),
  limits: z.object({ body: z.number(), notes: z.number(), note: z.number() }),
  subjects: z.array(
    z.object({
      /** Empty for the shared dossier. */
      slug: z.string(),
      name: z.string(),
      /** The current one first. */
      versions: z.array(
        z.object({
          version: z.number(),
          source: z.string(),
          when: z.string(),
          note: z.string(),
          notes: z.string(),
          body: z.string(),
        }),
      ),
      /** A refresh is asked for and not yet begun. */
      waiting: z.boolean(),
      /** A draft is asked for and not yet written. */
      draftWaiting: z.boolean(),
      /** A dossier is paid for once a day. */
      askedToday: z.boolean(),
      last: z.object({ when: z.string(), outcome: z.string() }).nullable(),
    }),
  ),
});

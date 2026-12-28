import { z } from 'zod';

// The longest a date can be
const MAX_TIME = 8.64e15;

/** The search text, cut to what a title needs. The database takes no NUL. */
export const searchSchema = z
  .string()
  .transform((text) => text.replaceAll('\0', '').trim().slice(0, 100))
  .catch('');

/**
 * One action on a title: one of `not`, `us` or `seen`. With `at`, the time of an earlier action of that kind, it is
 * taken back.
 */
export function dismissSchema(slugs: string[]) {
  const slug = z.enum(slugs);
  return z
    .strictObject({
      title: z.string().regex(/^tt\d+$/),
      not: slug.optional(),
      us: z.literal(true).optional(),
      seen: z
        .array(slug)
        .transform((chosen) => [...new Set(chosen)])
        .optional(),
      at: z.number().int().positive().max(MAX_TIME).optional(),
    })
    .refine((form) => [form.not, form.us, form.seen].filter((one) => one !== undefined).length === 1, {
      error: 'One action at a time',
    })
    .refine((form) => !form.us || form.at !== undefined || slugs.length > 1, {
      error: 'One viewer has nobody to share a row with',
    })
    .refine((form) => !form.seen || form.at !== undefined || form.seen.length > 0, { error: 'Nobody saw it' });
}

const viewerSchema = z.object({ slug: z.string(), name: z.string() });

const titleSchema = z.object({ titleId: z.string(), name: z.string(), about: z.string() });

const entrySchema = titleSchema.extend({
  poster: z.url(),
  /** What has been said of the title, in words. */
  said: z.array(z.string()),
  /** The viewers the caller can still say "not for" about. */
  notFor: z.array(viewerSchema),
  forUs: z.boolean(),
  seenBy: z.array(z.string()),
});

export const dismissPageSchema = z.object({
  viewers: z.array(viewerSchema),
  /** Whether the caller says what holds for the household, not only for a viewer. */
  household: z.boolean(),
  query: z.string(),
  /** More titles match than are listed. */
  more: z.boolean(),
  sections: z.array(
    z.object({
      heading: z.string(),
      entries: z.array(entrySchema),
      /** Of a search: what opens the group, how many titles it holds, and whether a typo was forgiven. */
      key: z.string().optional(),
      total: z.number().optional(),
      close: z.boolean(),
    }),
  ),
  recent: z.array(
    titleSchema.extend({
      what: z.string(),
      when: z.string(),
      /** What to send to take the action back. */
      undo: z.object({
        title: z.string(),
        not: z.string().optional(),
        us: z.literal(true).optional(),
        seen: z.array(z.string()).optional(),
        at: z.number(),
      }),
    }),
  ),
});

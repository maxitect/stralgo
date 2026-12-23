import { z } from 'zod';
import type { configSchema } from '../src/config.js';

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
          title: z.string().min(1),
          year: z.number().int(),
          type: z.enum(['movie', 'series']),
          audience,
          reason: z.string().min(1).max(140),
          sources: z.array(z.url({ protocol: /^https?$/ })),
        }),
      )
      .min(12)
      .max(18),
    dossier_updates: z
      .array(z.strictObject({ subject: audience, body: z.string().min(1), note: z.string().min(1) }))
      .optional(),
  });
}

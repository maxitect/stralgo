import { z } from 'zod';
import { chainHead } from '../../db/schema/settings.js';
import * as field from '../../settings-fields.js';

// Longer than any name a row or a tab can show. A character PostgreSQL cannot store is refused with the rest
const name = field.name
  .max(60, { error: 'must be 60 characters at most' })
  .regex(/^[^\p{Cc}]*$/u, { error: 'must be plain text' });

const rows = z.strictObject({ shared: name, viewer: name, single: name, picks: name, because: name });
const limits = z.strictObject({ maxPerRunUsd: field.dollars, maxPerMonthUsd: field.dollars });

/** One section of the page at a time. */
export const settingsSaveSchema = z.discriminatedUnion('group', [
  z.strictObject({ group: z.literal('viewers'), viewers: z.array(z.strictObject({ slug: z.string(), name })) }),
  z.strictObject({ group: z.literal('rows'), rows }),
  z.strictObject({
    group: z.literal('place'),
    region: field.region,
    releaseRegions: z
      .array(field.region)
      .min(1, { error: 'must name one country at least' })
      .refine((list) => new Set(list).size === list.length, { error: 'must name each country once' }),
    language: field.language,
  }),
  z.strictObject({ group: z.literal('timezone'), timezone: field.timezone }),
  z.strictObject({ group: z.literal('times'), times: z.partialRecord(z.enum(chainHead.enumValues), field.time) }),
  z.strictObject({ group: z.literal('limits'), limits }),
]);

/** Why each field was refused, by its place in what was sent, such as `releaseRegions.1`. Nothing was saved. */
export const settingsRefusedSchema = z.object({ error: z.string(), errors: z.record(z.string(), z.string()) });

export const settingsPageSchema = z.object({
  viewers: z.array(z.object({ slug: z.string(), name: z.string() })),
  rows,
  region: z.string(),
  releaseRegions: z.array(z.string()),
  language: z.string(),
  timezone: z.string(),
  times: z.array(
    z.object({ job: z.enum(chainHead.enumValues), name: z.string(), weekly: z.boolean(), at: z.string() }),
  ),
  limits,
  /** The fields saved here, for which `config.json` no longer counts: `rows.picks`, `times.curator`. */
  saved: z.array(z.string()),
  /** What asking for the home release dates again would take, and whether it waits to start. */
  recheck: z.object({ films: z.number(), minutes: z.number(), waiting: z.boolean() }),
});

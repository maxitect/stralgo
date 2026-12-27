import { readFileSync } from 'node:fs';
import { z } from 'zod';

const isIanaZone = (zone: string): boolean => {
  if (/^[+-]/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

const isLanguageTag = (tag: string): boolean => {
  try {
    Intl.getCanonicalLocales(tag);
    return true;
  } catch {
    return false;
  }
};

const name = z.string().min(1);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { error: 'must be a time as HH:MM' });
const region = z.string().regex(/^[A-Z]{2}$/, { error: 'must be a two-letter country code' });

const viewer = z.strictObject({
  slug: z
    .string()
    .regex(/^[a-z0-9-]+$/, { error: 'must be lowercase letters, digits or hyphens' })
    // Its rows would take the ids of the shared ones
    .refine((slug) => slug !== 'us', { error: '"us" is reserved for the shared rows' }),
  name,
});

// Who runs an AI feature until the admin chooses in the app (SPEC §8.3). `api`: the scheduler, through the Claude API.
// `host`: Claude Code on the server, whose script asks for the work (SPEC §10.8)
const runtime = z.enum(['api', 'host']).default('api');

export const configSchema = z
  .strictObject({
    viewers: z
      .array(viewer)
      .min(1)
      .superRefine((viewers, ctx) => {
        viewers.forEach(({ slug }, index) => {
          if (viewers.findIndex((other) => other.slug === slug) !== index) {
            ctx.addIssue({ code: 'custom', path: [index, 'slug'], message: `duplicate slug "${slug}"` });
          }
        });
      }),
    region,
    releaseRegions: z.array(region).min(1).optional(),
    language: z.string().refine(isLanguageTag, { error: 'must be a language tag such as en-US' }).default('en-US'),
    timezone: z.string().refine(isIanaZone, { error: 'must be an IANA time zone' }).default('UTC'),
    addon: z
      .strictObject({
        id: name.default('community.stralgo'),
        name: name.default('Stralgo'),
      })
      .prefault({}),
    rows: z
      .strictObject({
        shared: name.default('For Us'),
        viewer: name.default('For {name}'),
        single: name.default('For You'),
        picks: name.default("This Week's Picks"),
        because: name.default('Because You Watched'),
      })
      .prefault({}),
    curator: z
      .strictObject({
        enabled: z.boolean().default(false),
        runtime,
      })
      .prefault({}),
    // The weekly rewrite of the dossiers is paid for, so it is off until asked for (SPEC §7.4)
    dossierRefresh: z.strictObject({ enabled: z.boolean().default(false), runtime }).prefault({}),
    // A Claude model sorts the titles into categories (SPEC §8.3). Paid for, so it is off until asked for, and limited:
    // a run ends, and a month is over, before the most that the next request can cost would pass its limit
    categories: z
      .strictObject({
        enabled: z.boolean().default(false),
        runtime,
        maxPerRunUsd: z.number().positive().default(5),
        maxPerMonthUsd: z.number().positive().default(10),
      })
      .prefault({}),
    schedule: z.record(name, time).default({}),
  })
  .transform((config) => ({ ...config, releaseRegions: config.releaseRegions ?? [config.region] }));

export function loadConfig(path = process.env.CONFIG_PATH || './config.json'): z.infer<typeof configSchema> {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read configuration file ${path}: ${error instanceof Error ? error.message : error}`, { cause: error });
  }
  const result = configSchema.safeParse(json);
  if (!result.success) {
    throw new Error(`Invalid configuration in ${path}:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

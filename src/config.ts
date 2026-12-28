import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { dollars, language, name, region, time, timezone } from './settings-fields.js';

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
export const runtimes = ['api', 'host'] as const;
const runtime = z.enum(runtimes).default('api');
// `jev`: the scheduler too, through TypeSafe's API. For the categories alone
export const categoriesRuntimes = [...runtimes, 'jev'] as const;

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
    language: language.default('en-US'),
    timezone: timezone.default('UTC'),
    addon: z
      .strictObject({
        id: name.default('community.stralgo'),
        name: name.default('Stralgo'),
      })
      .prefault({}),
    rows: z
      .strictObject({
        picked: name.default('Picked by us'),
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
    // A model sorts the titles into categories (SPEC §8.3). Paid for, so it is off until asked for, and limited:
    // a run ends, and a month is over, before the most that the next request can cost would pass its limit
    categories: z
      .strictObject({
        enabled: z.boolean().default(false),
        runtime: z.enum(categoriesRuntimes).default('api'),
        maxPerRunUsd: dollars.default(5),
        maxPerMonthUsd: dollars.default(10),
      })
      .prefault({}),
    // What stralgo writes to the account (SPEC §4.4). Left out, `enabled` is not said: `stremioSwitches` in
    // `src/db/settings.ts` gives it its default, and only then is it announced before it starts
    stremioMarks: z.strictObject({ enabled: z.boolean().optional() }).prefault({}),
    stremioLikes: z.strictObject({ enabled: z.boolean().optional() }).prefault({}),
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

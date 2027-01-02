import { z } from 'zod';
import { chainHead } from '../../db/schema/settings.js';
import * as field from '../../settings-fields.js';

// Longer than any name a row or a tab can show. A character PostgreSQL cannot store is refused with the rest
export const plainName = field.name
  .max(60, { error: 'must be 60 characters at most' })
  .regex(/^[^\p{Cc}]*$/u, { error: 'must be plain text' });

const name = plainName;
const rows = z.strictObject({ picked: name, shared: name, viewer: name, single: name, picks: name, because: name });
const limits = z.strictObject({ maxPerRunUsd: field.dollars, maxPerMonthUsd: field.dollars });
const place = z.strictObject({
  region: field.region,
  releaseRegions: z
    .array(field.region)
    .min(1, { error: 'must name one country at least' })
    .refine((list) => new Set(list).size === list.length, { error: 'must name each country once' }),
  language: field.language,
});

/** One section of the page at a time, and of it only what was changed, so that a page left open undoes nothing. */
export const settingsSaveSchema = z.discriminatedUnion('group', [
  z.strictObject({ group: z.literal('viewers'), viewers: z.array(z.strictObject({ slug: z.string(), name })) }),
  z.strictObject({ group: z.literal('rows'), rows: rows.partial() }),
  place.partial().extend({ group: z.literal('place') }),
  z.strictObject({ group: z.literal('timezone'), timezone: field.timezone }),
  z.strictObject({ group: z.literal('times'), times: z.partialRecord(z.enum(chainHead.enumValues), field.time) }),
  z.strictObject({ group: z.literal('limits'), limits: limits.partial() }),
  z.strictObject({ group: z.literal('stremio'), stremio: z.strictObject({ marks: z.boolean(), likes: z.boolean() }).partial() }),
  // Empty: back to the environment's
  z.strictObject({ group: z.literal('trakt'), traktClientId: z.union([z.literal(''), field.traktClientId]) }),
]);

/** What of one kind of rating is in Stremio, and what still waits (SPEC §4.4). */
const sendingSchema = z.object({ on: z.boolean(), sent: z.number(), waiting: z.number() });

export const replaceStepSchema = z.discriminatedUnion('step', [
  z.strictObject({ step: z.enum(['count', 'off']) }),
  // The numbers that were on the page: others may have been counted since
  z.strictObject({ step: z.literal('confirm'), countedAt: z.iso.datetime() }),
]);

/** The switch that lets answers replace what is in Stremio. `marks` and `likes`: the kinds that were counted. */
const replaceSchema = z.object({
  state: z.enum(['off', 'counting', 'counted', 'on']),
  /** The counting did not get through. */
  failed: z.boolean(),
  /** When these numbers were counted, which the _yes_ names. */
  countedAt: z.string().nullable(),
  marks: z.boolean(),
  likes: z.boolean(),
  marksAdded: z.number(),
  marksRemoved: z.number(),
  likesSet: z.number(),
  likesRemoved: z.number(),
});

/** Why each field was refused, by its place in what was sent, such as `releaseRegions.1`. Nothing was saved. */
export const settingsRefusedSchema = z.object({ error: z.string(), errors: z.record(z.string(), z.string()) });

export const settingsPageSchema = z.object({
  viewers: z.array(z.object({ slug: z.string(), name: z.string() })),
  // As the file may have them, longer than the app takes
  rows: z.record(rows.keyof(), z.string()),
  region: z.string(),
  releaseRegions: z.array(z.string()),
  language: z.string(),
  timezone: z.string(),
  /** The time zones that can be chosen. */
  zones: z.array(z.string()),
  times: z.array(
    z.object({ job: z.enum(chainHead.enumValues), name: z.string(), weekly: z.boolean(), at: z.string() }),
  ),
  /** Those of sorting titles into categories. Null where they are not this admin's to set: they are the whole server's. */
  limits: limits.nullable(),
  stremio: z.object({
    marks: sendingSchema,
    likes: sendingSchema,
    replace: replaceSchema,
    /** When what waits starts to be sent, in the household's words. Null: nothing holds it. */
    startsAt: z.string().nullable(),
    /** Null where nothing is in the way. */
    problem: z.enum(['no key', 'key', 'unreadable']).nullable(),
  }),
  /** The client id that holds, empty where there is none, and how many accounts a new one would sign out. */
  trakt: z.object({ clientId: z.string(), connected: z.number() }),
  /** The fields saved here, for which `config.json` no longer counts: `rows.picks`, `times.curator`. */
  saved: z.array(z.string()),
  /**
   * What asking for the home release dates again would take, and whether it waits to start. Null where it is not
   * this admin's to ask: it is for the whole catalogue.
   */
  recheck: z.object({ films: z.number(), minutes: z.number(), waiting: z.boolean() }).nullable(),
  /** The language, the limits and the times of the shared jobs are the system admin's to set. */
  forServer: z.boolean(),
  /**
   * For an invited household: what it is called, which its admin types to remove it, and whether anybody else can be added.
   * Null for the one that `config.json` describes.
   */
  invited: z.object({ name: z.string(), full: z.boolean() }).nullable(),
});

/** Whether the results of the household's tests go to the system admin (SPEC §9.8), and whether the caller may say yes. */
export const sharingSchema = z.object({ on: z.boolean(), mayTurnOn: z.boolean() });
export const sharingSaveSchema = z.strictObject({ on: z.boolean() });

import { z } from 'zod';
import { learnerName } from '../../db/schema/learners.js';
import { strategyMeasure, strategyName, strategySource } from '../../db/schema/strategies.js';
import * as field from '../../settings-fields.js';
import { aiChoiceSchema, aiFeatureSchema } from './ai.js';
import { verdictOfFigure } from './experiments.js';
import { plainName, settingsPageSchema } from './settings.js';
import { statusJobSchema, statusSchema } from './status.js';
import { leaveSchema } from './welcome.js';

// The system admin's pages (SPEC §8.3). Nothing here may hold a title, a viewer, an error's text, a count of a household's
// rows or the time of day of its jobs

const householdSchema = z.object({
  id: z.number(),
  name: z.string(),
  /** What it cost this month, in dollars. */
  spent: z.number(),
  /** Null for the first, which has none. */
  limit: z.number().nullable(),
  /** All of it is spent. */
  atLimit: z.boolean(),
  /** The paid jobs that had no room in it when they last came due this month, though some is left. */
  leftOut: z.array(z.string()),
  /** The day of its latest rows. */
  rows: z.string().nullable(),
  /** False where its admin stopped half way: Stremio was never connected, so it has no jobs. */
  setUp: z.boolean(),
  /** Any but the first. */
  removable: z.boolean(),
  jobs: z.array(z.object({ name: z.string(), outcome: statusJobSchema.shape.last.unwrap().shape.outcome, day: z.string(), failed: z.boolean() })),
});

export const systemPageSchema = z.object({
  username: z.string(),
  /** What needs somebody, the most pressing first. */
  needs: z.array(
    z.object({
      said: z.string(),
      /** What it means, and what happens next. */
      means: z.string(),
      /** The page under `/system` where it is mended, the element there that it is about, and the words of the link. */
      page: z.enum(['households', 'jobs', 'backups', 'settings']),
      part: z.string(),
      link: z.string(),
    }),
  ),
  /** The month whose dollars are shown, in words. */
  month: z.string(),
  /** The shared job that runs next. */
  next: z.object({ name: z.string(), when: z.string() }).nullable(),
  households: z.array(householdSchema),
  /** What each household cost in the three months before, the latest first, by its id. None before the first that cost anything. */
  earlier: z.array(z.object({ month: z.string(), spent: z.array(z.object({ id: z.number(), usd: z.number() })) })),
  /** The links that were not used yet. */
  invitations: z.array(z.object({ id: z.number(), name: z.string(), country: z.string(), limit: z.number(), until: z.string() })),
  /** The limit an invitation has unless another is given, in dollars. */
  usualLimit: z.number(),
  jobs: z.array(statusJobSchema),
  /** `days`: how old the last one is, also where it cannot be seen from here. Null while there is none. */
  backups: statusSchema.shape.backups.unwrap().extend({ days: z.number().nullable(), old: z.boolean() }),
  tmdb: statusSchema.shape.tmdb,
  /** By name, and never more of one than whether it is set. */
  keys: z.array(z.object({ name: z.string(), use: z.string(), set: z.boolean(), missing: z.boolean() })),
  language: z.string(),
  limits: settingsPageSchema.shape.limits.unwrap(),
  times: settingsPageSchema.shape.times,
  categories: aiFeatureSchema,
});

const figureSchema = z.object({
  measure: z.enum(strategyMeasure.enumValues),
  /** What it measures, in words. */
  name: z.string(),
  engine: z.number(),
  strategy: z.number(),
  share: z.boolean(),
  /** Less of it is better. */
  lower: z.boolean(),
  /** The interval of the strategy's figure less the engine's. Null where there is none. */
  low: z.number().nullable(),
  high: z.number().nullable(),
  /** Null where the figure has no interval. */
  verdict: verdictOfFigure.nullable(),
});

const resultSchema = z.object({
  id: z.number(),
  source: z.enum(strategySource.enumValues),
  day: z.string(),
  /** What the test says in all, for a learner's. */
  said: z.string().nullable(),
  tooFew: z.number(),
  people: z.array(z.object({ person: z.number(), answers: z.number(), watches: z.number().nullable(), figures: z.array(figureSchema) })),
});

export const systemResultsSchema = z.object({
  strategies: z.array(
    z.object({
      id: z.enum(strategyName.enumValues),
      name: z.string(),
      about: z.string(),
      /** For a learner: whether every household is offered it, and why it cannot run here. Null for the others. */
      learner: z.object({ offered: z.boolean(), unavailable: z.string().nullable(), machine: z.string().nullable(), checkable: z.boolean() }).nullable(),
      /** The latest version first, and in each every household's latest result of each kind. */
      versions: z.array(z.object({ version: z.string(), households: z.array(z.object({ name: z.string(), results: z.array(resultSchema) })) })),
    }),
  ),
  /** How many households share, and how many people all these results are of. */
  sharing: z.number(),
  people: z.number(),
});

export const limitSchema = z.strictObject({ household: z.number().int().positive(), monthUsd: z.number().min(0).max(100_000) });

export const inviteSchema = z.strictObject({
  name: plainName,
  country: field.region,
  monthUsd: limitSchema.shape.monthUsd,
});
export const invitationSchema = z.object({ name: z.string(), url: z.string() });
export const takeBackSchema = z.strictObject({ id: z.number().int().positive() });
export const removeHouseholdSchema = leaveSchema.extend({ household: limitSchema.shape.household });

const change = settingsPageSchema.shape;
export const systemSettingsSchema = z.discriminatedUnion('group', [
  z.strictObject({ group: z.literal('language'), language: field.language }),
  z.strictObject({ group: z.literal('limits'), limits: z.strictObject({ maxPerRunUsd: field.dollars, maxPerMonthUsd: field.dollars }).partial() }),
  z.strictObject({ group: z.literal('times'), times: z.partialRecord(change.times.element.shape.job, field.time) }),
]);

export const categoriesChoiceSchema = z.object(aiChoiceSchema.shape).omit({ feature: true });

const learner = z.enum(learnerName.enumValues);
export const learnerAskSchema = z.strictObject({ learner });
export const offerSchema = z.strictObject({ learner, offered: z.boolean() });

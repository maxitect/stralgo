import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { aiProvider } from './ai.js';
import { users } from './auth.js';
import { titles } from './titles.js';
import { householdId, ofHousehold } from './households.js';

// SPEC §8.3: which concepts and universes a model put each title in, what it was asked and what it cost

// `all`: started by hand over the catalogue. `new`: what a day brought. `listed`: titles named by hand.
// `import`: answers paid for in another database
export const categoryRunKind = pgEnum('category_run_kind', ['all', 'new', 'listed', 'import']);
// `failed`: it was paid for, or may have been, and brought nothing that could be used. `unanswered`: it can be asked
// again as if it never was
export const categoryOutcome = pgEnum('category_outcome', ['judged', 'failed', 'unanswered']);
export const categoryVerdict = pgEnum('category_verdict', ['about', 'unsure']);

const id = () => integer('id').primaryKey().generatedAlwaysAsIdentity();
const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });
const probability = (name: string) => numeric(name, { precision: 5, scale: 4, mode: 'number' });
const usd = (name: string) => numeric(name, { precision: 10, scale: 6, mode: 'number' });
// A concept's or universe's slug: they are lists in `src/engine/`, so there is no table to point at
const category = () => text('category').notNull();
const titleId = () =>
  text('title_id')
    .notNull()
    .references(() => titles.imdbId);

// One wording of all the definitions together, known by its hash
export const categoryVersions = pgTable('category_versions', {
  id: id(),
  hash: text('hash').notNull().unique(),
});

export const categoryDefinitions = pgTable(
  'category_definitions',
  {
    versionId: integer('version_id')
      .notNull()
      .references(() => categoryVersions.id),
    category: category(),
    definition: text('definition').notNull(),
    // The probability from which a title belongs. Null for a wording that is not answered with one
    cut: probability('cut'),
  },
  (table) => [
    primaryKey({ columns: [table.versionId, table.category] }),
    check('category_definitions_cut_check', sql`${table.cut} > 0 and ${table.cut} <= 1`),
  ],
);

export const categoryRuns = pgTable(
  'category_runs',
  {
    id: id(),
    kind: categoryRunKind('kind').notNull(),
    versionId: integer('version_id')
      .notNull()
      .references(() => categoryVersions.id),
    model: text('model').notNull(),
    // Who was asked. An import asked nobody here, and keeps the default
    provider: aiProvider('provider').notNull().default('api'),
    startedAt: time('started_at').notNull().defaultNow(),
    finishedAt: time('finished_at'),
  },
  // Two at once would pay for the same titles
  (table) => [
    uniqueIndex('category_runs_open_unique')
      .on(table.kind)
      .where(sql`${table.finishedAt} is null`),
  ],
);

// One order placed with the API: a batch, or a single request. The most it can cost is booked before it is sent, and
// counts until the real cost is known
export const categoryCalls = pgTable(
  'category_calls',
  {
    id: id(),
    runId: integer('run_id')
      .notNull()
      .references(() => categoryRuns.id),
    // Names its requests to the API, so that a batch whose answer was lost on the way is known again
    key: uuid('key').notNull().unique().defaultRandom(),
    batched: boolean('batched').notNull(),
    batchId: text('batch_id').unique(),
    openedAt: time('opened_at').notNull().defaultNow(),
    closedAt: time('closed_at'),
    reservedUsd: usd('reserved_usd').notNull(),
    costUsd: usd('cost_usd'),
  },
  (table) => [
    check('category_calls_closed_check', sql`(${table.closedAt} is null) = (${table.costUsd} is null)`),
    check('category_calls_batch_check', sql`${table.batched} or ${table.batchId} is null`),
    check('category_calls_usd_check', sql`${table.reservedUsd} >= 0 and ${table.costUsd} >= 0`),
  ],
);

export const categoryCallTitles = pgTable(
  'category_call_titles',
  {
    callId: integer('call_id')
      .notNull()
      .references(() => categoryCalls.id),
    titleId: titleId(),
    // Where the title stands in the call, which is all that a reply names it by
    request: integer('request').notNull(),
    number: integer('number').notNull(),
    // SHA-256 of the overview and the TMDB genres. A change of the genres calls for a new judgement. One of the overview
    // alone does not: the hash then becomes that of the new one (SPEC §4.1)
    inputHash: text('input_hash').notNull(),
    // Null while the call is open
    outcome: categoryOutcome('outcome'),
  },
  (table) => [
    primaryKey({ columns: [table.callId, table.titleId] }),
    unique().on(table.callId, table.request, table.number),
    index('category_call_titles_title_index').on(table.titleId),
    // A title on its way is in no second call, whatever becomes of the job's lock
    uniqueIndex('category_call_titles_open_unique')
      .on(table.titleId)
      .where(sql`${table.outcome} is null`),
  ],
);

// The judgement that stands: the title's latest
export const titleJudgements = pgTable(
  'title_judgements',
  {
    titleId: text('title_id').primaryKey(),
    callId: integer('call_id').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'title_judgements_call_title_fk',
      columns: [table.callId, table.titleId],
      foreignColumns: [categoryCallTitles.callId, categoryCallTitles.titleId],
    }),
  ],
);

export const titleCategories = pgTable(
  'title_categories',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titleJudgements.titleId, { onDelete: 'cascade' }),
    category: category(),
    verdict: categoryVerdict('verdict').notNull(),
    // Null from a model that gives none
    reason: text('reason'),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.category] }), index('title_categories_category_index').on(table.category)],
);

// What Jev answered, of which `category_definitions.cut` says who belongs, so that a new cut needs no new run. Below
// `jev_min_kept` nothing is stored
export const titleProbabilities = pgTable(
  'title_probabilities',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titleJudgements.titleId, { onDelete: 'cascade' }),
    category: category(),
    probability: probability('probability').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.category] }),
    index('title_probabilities_category_index').on(table.category),
    check('title_probabilities_probability_check', sql`${table.probability} between 0 and 1`),
  ],
);

// What a person said of a title and a category. A fact for the household: it goes before any judgement
export const categoryCorrections = pgTable(
  'category_corrections',
  {
    titleId: titleId(),
    category: category(),
    belongs: boolean('belongs').notNull(),
    // Null once the account is gone. The correction stands
    userId: text('user_id'),
    correctedAt: time('corrected_at').notNull().defaultNow(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.category] }),
    check('category_corrections_category_slug', sql`${table.category} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    ofHousehold(),
    unique('category_corrections_household_title_id_category_unique').on(table.householdId, table.titleId, table.category),
    foreignKey({
      name: 'category_corrections_user_id_household_fk',
      columns: [table.householdId, table.userId],
      foreignColumns: [users.householdId, users.id],
    }).onDelete('set null'),
  ],
);

// The titles a run brought into a category or took out of it
export const categoryRunChanges = pgTable(
  'category_run_changes',
  {
    runId: integer('run_id')
      .notNull()
      .references(() => categoryRuns.id),
    titleId: titleId(),
    category: category(),
    joined: boolean('joined').notNull(),
  },
  (table) => [primaryKey({ columns: [table.runId, table.titleId, table.category] })],
);

import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  unique,
} from 'drizzle-orm/pg-core';
import { titles, titleType } from './titles.js';
import { viewers } from './viewers.js';
import { householdId, ofHousehold } from './households.js';

export const curatorStatus = pgEnum('curator_status', ['succeeded', 'failed']);

// SPEC §7.2 step 4
export const pickOutcome = pgEnum('pick_outcome', ['valid', 'unresolved', 'engaged', 'repeated', 'dismissed', 'duplicate']);

const time = (name: string) => timestamp(name, { withTimezone: true }).notNull();

// The three tables are append-only: a trigger rejects UPDATE and DELETE. A run is inserted once, when it has ended
export const curatorRuns = pgTable(
  'curator_runs',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    startedAt: time('started_at'),
    finishedAt: time('finished_at'),
    status: curatorStatus('status').notNull(),
    failureReason: text('failure_reason'),
    // What the agent printed. No code reads it
    raw: text('raw').notNull(),
    householdId: householdId(),
  },
  (table) => [
    check('curator_runs_failure_reason_check', sql`(${table.status} = 'failed') = (${table.failureReason} is not null)`),
    check('curator_runs_failure_reason_text_check', sql`${table.failureReason} <> ''`),
    check('curator_runs_finished_at_check', sql`${table.finishedAt} >= ${table.startedAt}`),
    ofHousehold(),
    unique('curator_runs_household_id_unique').on(table.householdId, table.id),
  ],
);

export const curatorPicks = pgTable(
  'curator_picks',
  {
    runId: integer('run_id').notNull(),
    position: integer('position').notNull(),
    // As the agent gave them
    title: text('title').notNull(),
    year: integer('year').notNull(),
    type: titleType('type').notNull(),
    // Null for the shared audience
    viewerId: integer('viewer_id'),
    reason: text('reason').notNull(),
    // Null when the pick resolved to nothing, or to a title a failed run did not add
    titleId: text('title_id').references(() => titles.imdbId),
    outcome: pickOutcome('outcome').notNull(),
    // One viewer loves it and another has not seen it: it was on the brief's list of those (SPEC §7.2)
    forOther: boolean('for_other').notNull().default(false),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.position] }),
    uniqueIndex('curator_picks_valid_title_unique')
      .on(table.runId, table.titleId)
      .where(sql`${table.outcome} = 'valid'`),
    uniqueIndex('curator_picks_one_for_other')
      .on(table.runId)
      .where(sql`${table.forOther} and ${table.outcome} = 'valid'`),
    check('curator_picks_for_other_check', sql`not ${table.forOther} or ${table.viewerId} is null`),
    check('curator_picks_position_check', sql`${table.position} > 0`),
    check('curator_picks_unresolved_check', sql`${table.outcome} <> 'unresolved' or ${table.titleId} is null`),
    ofHousehold(),
    unique('curator_picks_household_run_id_position_unique').on(table.householdId, table.runId, table.position),
    foreignKey({
      name: 'curator_picks_run_id_household_fk',
      columns: [table.householdId, table.runId],
      foreignColumns: [curatorRuns.householdId, curatorRuns.id],
    }),
    foreignKey({
      name: 'curator_picks_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

export const curatorPickSources = pgTable(
  'curator_pick_sources',
  {
    runId: integer('run_id').notNull(),
    position: integer('position').notNull(),
    url: text('url').notNull(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.position, table.url] }),
    foreignKey({
      // The generated name would pass Postgres's 63 characters
      name: 'curator_pick_sources_pick_fk',
      columns: [table.householdId, table.runId, table.position],
      foreignColumns: [curatorPicks.householdId, curatorPicks.runId, curatorPicks.position],
    }),
    ofHousehold(),
  ],
);

export const curatorRuntime = pgEnum('curator_runtime', ['api', 'host']);

// SPEC §7.5: what one run of the agent was told, searched, answered and cost. Append-only like the tables above: a
// trace is inserted once, when the run has ended. It holds the household's tastes, so only the admin reads it
export const curatorTraces = pgTable(
  'curator_traces',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    runtime: curatorRuntime('runtime').notNull(),
    // The start of the prompt's SHA-256
    promptVersion: text('prompt_version').notNull(),
    brief: text('brief').notNull(),
    // How it ended: in a run, whose status says the rest, or before one for the reason given
    runId: integer('run_id').unique(),
    failureReason: text('failure_reason'),
    householdId: householdId(),
  },
  (table) => [
    check('curator_traces_end_check', sql`(${table.runId} is null) = (${table.failureReason} is not null)`),
    check('curator_traces_failure_reason_check', sql`${table.failureReason} <> ''`),
    ofHousehold(),
    unique('curator_traces_household_id_unique').on(table.householdId, table.id),
    foreignKey({
      name: 'curator_traces_run_id_household_fk',
      columns: [table.householdId, table.runId],
      foreignColumns: [curatorRuns.householdId, curatorRuns.id],
    }),
  ],
);

// The first round, and the correction if there was one
export const curatorTraceCalls = pgTable(
  'curator_trace_calls',
  {
    traceId: integer('trace_id').notNull(),
    round: integer('round').notNull(),
    // What followed the brief in the correction round
    sentBack: text('sent_back'),
    reply: text('reply').notNull(),
    // Why the call ended without a complete reply
    error: text('error'),
    // Null when the agent did not say
    model: text('model'),
    startedAt: time('started_at'),
    finishedAt: time('finished_at'),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    // Null when it is not known: a request was cut off
    costUsd: numeric('cost_usd', { precision: 10, scale: 6, mode: 'number' }),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.traceId, table.round] }),
    check('curator_trace_calls_round_check', sql`${table.round} in (1, 2)`),
    check('curator_trace_calls_sent_back_check', sql`(${table.round} = 1) = (${table.sentBack} is null)`),
    check('curator_trace_calls_finished_at_check', sql`${table.finishedAt} >= ${table.startedAt}`),
    check('curator_trace_calls_usage_check', sql`${table.inputTokens} >= 0 and ${table.outputTokens} >= 0 and ${table.costUsd} >= 0`),
    ofHousehold(),
    unique('curator_trace_calls_household_trace_id_round_unique').on(table.householdId, table.traceId, table.round),
    foreignKey({
      name: 'curator_trace_calls_trace_id_household_fk',
      columns: [table.householdId, table.traceId],
      foreignColumns: [curatorTraces.householdId, curatorTraces.id],
    }),
  ],
);

export const curatorTraceSearches = pgTable(
  'curator_trace_searches',
  {
    traceId: integer('trace_id').notNull(),
    round: integer('round').notNull(),
    position: integer('position').notNull(),
    query: text('query').notNull(),
    // A search that was refused or failed, which does not count as used
    error: text('error'),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.traceId, table.round, table.position] }),
    foreignKey({
      name: 'curator_trace_searches_call_fk',
      columns: [table.householdId, table.traceId, table.round],
      foreignColumns: [curatorTraceCalls.householdId, curatorTraceCalls.traceId, curatorTraceCalls.round],
    }),
    check('curator_trace_searches_position_check', sql`${table.position} > 0`),
    ofHousehold(),
    unique('curator_trace_searches_household_trace_id_round_position_unique').on(
      table.householdId,
      table.traceId,
      table.round,
      table.position,
    ),
  ],
);

export const curatorTraceResults = pgTable(
  'curator_trace_results',
  {
    traceId: integer('trace_id').notNull(),
    round: integer('round').notNull(),
    search: integer('search').notNull(),
    position: integer('position').notNull(),
    url: text('url').notNull(),
    title: text('title').notNull(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.traceId, table.round, table.search, table.position] }),
    foreignKey({
      name: 'curator_trace_results_search_fk',
      columns: [table.householdId, table.traceId, table.round, table.search],
      foreignColumns: [
        curatorTraceSearches.householdId,
        curatorTraceSearches.traceId,
        curatorTraceSearches.round,
        curatorTraceSearches.position,
      ],
    }),
    check('curator_trace_results_position_check', sql`${table.position} > 0`),
    ofHousehold(),
  ],
);

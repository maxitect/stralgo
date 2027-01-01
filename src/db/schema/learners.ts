import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { learnerDevices } from '../../sources/learner.js';
import { titles, titleType } from './titles.js';
import { viewers } from './viewers.js';
import { householdId, ofHousehold } from './households.js';

// SPEC §9.2 and §9.7: the learners that are experiments. None of this is read by a row, a reason or the curator
export const learnerName = pgEnum('learner_name', ['linear', 'tabpfn']);
export const learnerDevice = pgEnum('learner_device', learnerDevices);
export const learnerTestKind = pgEnum('learner_test_kind', ['test', 'confirmation']);
export const learnerTestState = pgEnum('learner_test_state', ['waiting', 'running', 'paused', 'done', 'stopped', 'failed']);
export const learnerTestSection = pgEnum('learner_test_section', [
  'watches_5',
  'watches_15',
  'order',
  'rows',
  'rows_films',
  'rows_series',
  'share',
]);
export const learnerMeasure = pgEnum('learner_measure', [
  'hits_5',
  'recall_5',
  'log_rank_5',
  'recall_15',
  'order',
  'order_like_votes',
  'order_alone',
  'rows_liked',
  'rows_refused',
  'lower_share',
]);
export const learnerRowGroup = pgEnum('learner_row_group', ['for_us', 'own']);

const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

// What the admin chose on _Settings_. A learner without a row is not asked about
export const learnerChoices = pgTable(
  'learner_choices',
  {
    learner: learnerName('learner').primaryKey(),
    asking: boolean('asking').notNull(),
    chosenAt: time('chosen_at').notNull().defaultNow(),
    householdId: householdId(),
  },
  (table) => [ofHousehold(), unique('learner_choices_household_learner_unique').on(table.householdId, table.learner)],
);

export const learnerTests = pgTable(
  'learner_tests',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    learner: learnerName('learner').notNull(),
    kind: learnerTestKind('kind').notNull(),
    state: learnerTestState('state').notNull().default('waiting'),
    requestedAt: time('requested_at').notNull().defaultNow(),
    startedAt: time('started_at'),
    finishedAt: time('finished_at'),
    /** The day the test takes as today. */
    asOf: time('as_of'),
    stopRequested: boolean('stop_requested').notNull().default(false),
    /** The time spent working, over every start. */
    seconds: doublePrecision('seconds').notNull().default(0),
    error: text('error'),
    // What follows is of a learner that the service runs. No test mixes two devices or two versions of it
    device: learnerDevice('device'),
    serviceVersion: text('service_version'),
    /** The calls a test is likely to make, those it has made, and the time they took. */
    calls: integer('calls'),
    fetched: integer('fetched').notNull().default(0),
    fetchSeconds: doublePrecision('fetch_seconds').notNull().default(0),
    /** When a part or a reply was last kept. */
    progressedAt: time('progressed_at'),
    householdId: householdId(),
  },
  (table) => [
    // One test at a time
    uniqueIndex('learner_tests_unfinished_unique')
      .on(sql`(true)`)
      .where(sql`${table.state} in ('waiting', 'running', 'paused')`),
    uniqueIndex('learner_tests_household_unfinished_unique')
      .on(table.householdId)
      .where(sql`${table.state} in ('waiting', 'running', 'paused')`),
    check('learner_tests_finished_check', sql`(${table.state} in ('done', 'stopped', 'failed')) = (${table.finishedAt} is not null)`),
    ofHousehold(),
    unique('learner_tests_household_id_unique').on(table.householdId, table.id),
  ],
);

// The learner service as the scheduler last saw it, since a request handler calls no other service. No row: none is run
export const learnerService = pgTable(
  'learner_service',
  {
    learner: learnerName('learner').primaryKey(),
    answering: boolean('answering').notNull(),
    seenAt: time('seen_at').notNull().defaultNow(),
    // The last check of the machine, all of it or none
    checkedAt: time('checked_at'),
    version: text('version'),
    device: learnerDevice('device'),
    processors: doublePrecision('processors'),
    memoryBytes: bigint('memory_bytes', { mode: 'number' }),
    gpuName: text('gpu_name'),
    gpuFreeBytes: bigint('gpu_free_bytes', { mode: 'number' }),
    /** The trial: none where the memory was too little or it failed. */
    fitSeconds: doublePrecision('fit_seconds'),
    blockSeconds: doublePrecision('block_seconds'),
    checkError: text('check_error'),
  },
  (table) => [
    check(
      'learner_service_check_check',
      sql`num_nulls(${table.checkedAt}, ${table.version}, ${table.device}, ${table.processors}, ${table.memoryBytes}) in (0, 5)`,
    ),
    check('learner_service_gpu_check', sql`(${table.gpuName} is null) = (${table.gpuFreeBytes} is null)`),
    check('learner_service_trial_check', sql`(${table.fitSeconds} is null) = (${table.blockSeconds} is null)`),
  ],
);

/** The parts of an unfinished or finished test that are worked out, so that one that gave way goes on after them. */
export const learnerTestParts = pgTable(
  'learner_test_parts',
  {
    testId: integer('test_id').notNull(),
    section: learnerTestSection('section').notNull(),
    /** Null for a part of every viewer together. */
    viewerId: integer('viewer_id'),
    householdId: householdId(),
  },
  (table) => [
    unique().on(table.testId, table.section, table.viewerId).nullsNotDistinct(),
    ofHousehold(),
    foreignKey({
      name: 'learner_test_parts_test_id_household_fk',
      columns: [table.householdId, table.testId],
      foreignColumns: [learnerTests.householdId, learnerTests.id],
    }),
    foreignKey({
      name: 'learner_test_parts_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

export const learnerTestFigures = pgTable(
  'learner_test_figures',
  {
    testId: integer('test_id').notNull(),
    viewerId: integer('viewer_id').notNull(),
    measure: learnerMeasure('measure').notNull(),
    /** With `titleType`, what a figure of the rows is of. A null type is both together. */
    rowGroup: learnerRowGroup('row_group'),
    titleType: titleType('title_type'),
    engine: doublePrecision('engine').notNull(),
    learner: doublePrecision('learner').notNull(),
    /** The 95% interval of the learner less the engine, where the figure has one. */
    low: doublePrecision('low'),
    high: doublePrecision('high'),
    /** Of how many hidden titles or pairs, where the figure counts them. */
    of: integer('of'),
    householdId: householdId(),
  },
  (table) => [
    unique().on(table.testId, table.viewerId, table.measure, table.rowGroup, table.titleType).nullsNotDistinct(),
    check('learner_test_figures_interval_check', sql`(${table.low} is null) = (${table.high} is null)`),
    check('learner_test_figures_group_check', sql`${table.rowGroup} is not null or ${table.titleType} is null`),
    ofHousehold(),
    foreignKey({
      name: 'learner_test_figures_test_id_household_fk',
      columns: [table.householdId, table.testId],
      foreignColumns: [learnerTests.householdId, learnerTests.id],
    }),
    foreignKey({
      name: 'learner_test_figures_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

/** The points of the protocol that a finished test settled: 1 to 5 by a test, 6 by a confirmation. */
export const learnerTestPoints = pgTable(
  'learner_test_points',
  {
    testId: integer('test_id').notNull(),
    point: smallint('point').notNull(),
    passed: boolean('passed').notNull(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.testId, table.point] }),
    check('learner_test_points_point_check', sql`${table.point} between 1 and 6`),
    ofHousehold(),
    foreignKey({
      name: 'learner_test_points_test_id_household_fk',
      columns: [table.householdId, table.testId],
      foreignColumns: [learnerTests.householdId, learnerTests.id],
    }),
  ],
);

/** The answers a test has read. Every other answer stays sealed. */
export const learnerReadAnswers = pgTable(
  'learner_read_answers',
  {
    viewerId: integer('viewer_id').notNull(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    /** The test that read it first. Null for those the record was started with by a date. */
    testId: integer('test_id'),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.titleId] }),
    ofHousehold(),
    foreignKey({
      name: 'learner_read_answers_test_id_household_fk',
      columns: [table.householdId, table.testId],
      foreignColumns: [learnerTests.householdId, learnerTests.id],
    }),
    foreignKey({
      name: 'learner_read_answers_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

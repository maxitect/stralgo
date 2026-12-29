import { sql } from 'drizzle-orm';
import {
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
} from 'drizzle-orm/pg-core';
import { titles, titleType } from './titles.js';
import { viewers } from './viewers.js';

// SPEC §9.2 and §9.7: the learners that are experiments. None of this is read by a row, a reason or the curator
export const learnerName = pgEnum('learner_name', ['linear']);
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
export const learnerChoices = pgTable('learner_choices', {
  learner: learnerName('learner').primaryKey(),
  asking: boolean('asking').notNull(),
  chosenAt: time('chosen_at').notNull().defaultNow(),
});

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
  },
  (table) => [
    // One test at a time
    uniqueIndex('learner_tests_unfinished_unique')
      .on(sql`(true)`)
      .where(sql`${table.state} in ('waiting', 'running', 'paused')`),
    check(
      'learner_tests_finished_check',
      sql`(${table.state} in ('done', 'stopped', 'failed')) = (${table.finishedAt} is not null)`,
    ),
  ],
);

/** The parts of an unfinished or finished test that are worked out, so that one that gave way goes on after them. */
export const learnerTestParts = pgTable(
  'learner_test_parts',
  {
    testId: integer('test_id')
      .notNull()
      .references(() => learnerTests.id),
    section: learnerTestSection('section').notNull(),
    /** Null for a part of every viewer together. */
    viewerId: integer('viewer_id').references(() => viewers.id),
  },
  (table) => [unique().on(table.testId, table.section, table.viewerId).nullsNotDistinct()],
);

export const learnerTestFigures = pgTable(
  'learner_test_figures',
  {
    testId: integer('test_id')
      .notNull()
      .references(() => learnerTests.id),
    viewerId: integer('viewer_id')
      .notNull()
      .references(() => viewers.id),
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
  },
  (table) => [
    unique().on(table.testId, table.viewerId, table.measure, table.rowGroup, table.titleType).nullsNotDistinct(),
    check('learner_test_figures_interval_check', sql`(${table.low} is null) = (${table.high} is null)`),
    check('learner_test_figures_group_check', sql`${table.rowGroup} is not null or ${table.titleType} is null`),
  ],
);

/** The points of the protocol that a finished test settled: 1 to 5 by a test, 6 by a confirmation. */
export const learnerTestPoints = pgTable(
  'learner_test_points',
  {
    testId: integer('test_id')
      .notNull()
      .references(() => learnerTests.id),
    point: smallint('point').notNull(),
    passed: boolean('passed').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.testId, table.point] }),
    check('learner_test_points_point_check', sql`${table.point} between 1 and 6`),
  ],
);

/** The answers a test has read. Every other answer stays sealed. */
export const learnerReadAnswers = pgTable(
  'learner_read_answers',
  {
    viewerId: integer('viewer_id')
      .notNull()
      .references(() => viewers.id),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    /** The test that read it first. Null for those the record was started with by a date. */
    testId: integer('test_id').references(() => learnerTests.id),
  },
  (table) => [primaryKey({ columns: [table.viewerId, table.titleId] })],
);

import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, integer, numeric, pgEnum, pgTable, primaryKey, smallint, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { householdId, ofHousehold } from './households.js';
import { learnerName, learnerRowGroup } from './learners.js';
import { titleType } from './titles.js';

// SPEC §9.8: how well each strategy did on a household's own answers, as numbers alone, for the system admin. Nothing
// here may name a viewer, a title or a time of day, and what counts something is a multiple of ten

export const strategyName = pgEnum('strategy_name', ['linear', 'tabpfn', 'standard', 'chance', 'backtest']);
/** Where a result is from: a learner's test or confirmation (§9.2), a comparison of versions (§9.7), or the backtest. */
export const strategySource = pgEnum('strategy_source', ['test', 'confirmation', 'comparison', 'backtest']);
export const strategyMeasure = pgEnum('strategy_measure', [
  'recall_5',
  'log_rank_5',
  'recall_15',
  'log_rank_15',
  'order',
  'order_like_votes',
  'order_alone',
  'rows_liked',
  'rows_refused',
  'lower_share',
  'yes_share',
]);

export const strategyResults = pgTable(
  'strategy_results',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    strategy: strategyName('strategy').notNull(),
    source: strategySource('source').notNull(),
    /** What was measured: the learner service's version, or that of the engine's settings. */
    version: text('version').notNull(),
    /** The day on the household's clock. Never the time. */
    storedOn: date('stored_on').notNull(),
    /** The people left out because they gave too few answers. */
    tooFew: smallint('too_few').notNull(),
    householdId: householdId(),
  },
  (table) => [
    check('strategy_results_too_few', sql`${table.tooFew} >= 0`),
    ofHousehold(),
    unique('strategy_results_household_id_unique').on(table.householdId, table.id),
  ],
);

/** Person 1, person 2 and so on, in an order drawn for this result alone. */
export const strategyResultPeople = pgTable(
  'strategy_result_people',
  {
    resultId: integer('result_id').notNull(),
    person: smallint('person').notNull(),
    answers: integer('answers').notNull(),
    /** Null where no watch was looked at. */
    watches: integer('watches'),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.resultId, table.person] }),
    check('strategy_result_people_person', sql`${table.person} > 0`),
    check('strategy_result_people_tens', sql`${table.answers} >= 0 and ${table.answers} % 10 = 0 and ${table.watches} >= 0 and ${table.watches} % 10 = 0`),
    ofHousehold(),
    unique('strategy_result_people_household_unique').on(table.householdId, table.resultId, table.person),
    foreignKey({
      name: 'strategy_result_people_result_id_household_fk',
      columns: [table.householdId, table.resultId],
      foreignColumns: [strategyResults.householdId, strategyResults.id],
    }).onDelete('cascade'),
  ],
);

// Three decimals: a share with more would tell the counts it was worked out from
const figure = (name: string) => numeric(name, { precision: 8, scale: 3, mode: 'number' });

export const strategyResultFigures = pgTable(
  'strategy_result_figures',
  {
    resultId: integer('result_id').notNull(),
    person: smallint('person').notNull(),
    measure: strategyMeasure('measure').notNull(),
    /** With `titleType`, what a figure of the rows is of. A null type is both together. */
    rowGroup: learnerRowGroup('row_group'),
    titleType: titleType('title_type'),
    engine: figure('engine').notNull(),
    strategy: figure('strategy').notNull(),
    /** The 95% interval of the strategy less the engine, where the figure has one. */
    low: figure('low'),
    high: figure('high'),
    householdId: householdId(),
  },
  (table) => [
    unique('strategy_result_figures_one_of_each').on(table.resultId, table.person, table.measure, table.rowGroup, table.titleType).nullsNotDistinct(),
    check('strategy_result_figures_interval', sql`(${table.low} is null) = (${table.high} is null)`),
    ofHousehold(),
    foreignKey({
      name: 'strategy_result_figures_person_household_fk',
      columns: [table.householdId, table.resultId, table.person],
      foreignColumns: [strategyResultPeople.householdId, strategyResultPeople.resultId, strategyResultPeople.person],
    }).onDelete('cascade'),
  ],
);

/** The points of the protocol that a learner's test or confirmation settled (SPEC §9.2). */
export const strategyResultPoints = pgTable(
  'strategy_result_points',
  {
    resultId: integer('result_id').notNull(),
    point: smallint('point').notNull(),
    passed: boolean('passed').notNull(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.resultId, table.point] }),
    check('strategy_result_points_point', sql`${table.point} between 1 and 6`),
    ofHousehold(),
    foreignKey({
      name: 'strategy_result_points_result_id_household_fk',
      columns: [table.householdId, table.resultId],
      foreignColumns: [strategyResults.householdId, strategyResults.id],
    }).onDelete('cascade'),
  ],
);

/** Which learners every household finds under _Experimental_. One with no row is offered. */
export const strategyOffers = pgTable('strategy_offers', {
  learner: learnerName('learner').primaryKey(),
  offered: boolean('offered').notNull(),
  changedAt: timestamp('changed_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
});

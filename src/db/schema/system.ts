import { sql } from 'drizzle-orm';
import { boolean, check, date, doublePrecision, integer, pgTable, pgView, smallint, text, timestamp } from 'drizzle-orm/pg-core';
import { jobOutcome } from './job-runs.js';
import { learnerRowGroup } from './learners.js';
import { strategyMeasure, strategyName, strategySource } from './strategies.js';
import { titleType } from './titles.js';

/** The open link that makes the system admin's account (SPEC §8.3), one at most. Using it deletes the row. */
export const systemAdminLink = pgTable(
  'system_admin_link',
  {
    id: smallint('id').primaryKey().default(1),
    /** SHA-256 of the code in the link, in hexadecimal. */
    codeHash: text('code_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [check('system_admin_link_one_row', sql`${table.id} = 1`)],
);

/**
 * The open links that each make a household and its admin (SPEC §8.3). Using one deletes the row. There is no household yet,
 * so what the system admin chose for it waits here.
 */
export const householdInvitations = pgTable(
  'household_invitations',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    /** SHA-256 of the code in the link, in hexadecimal. */
    codeHash: text('code_hash').notNull().unique(),
    name: text('name').notNull(),
    country: text('country').notNull(),
    monthUsd: doublePrecision('month_usd').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    check('household_invitations_code_hash', sql`${table.codeHash} ~ '^[0-9a-f]{64}$'`),
    check('household_invitations_name', sql`${table.name} <> ''`),
    check('household_invitations_country', sql`${table.country} ~ '^[A-Z]{2}$'`),
    check('household_invitations_month_usd', sql`${table.monthUsd} >= 0`),
  ],
);

// SPEC §10.3: all that the system admin's role may read. The views have their owner's rights and go past the policies, so
// each column is named, and none may hold a title, a viewer, an error's text, a count of rows or a household's time of day

// The first household's own clock is in `config.json` until it is saved in the app
const clockOf = (household: string) => sql.raw(`coalesce((select s.timezone from household_settings s where s.household_id = ${household}), 'UTC')`);

export const systemHouseholds = pgView('system_households', {
  id: integer('id').notNull(),
  name: text('name').notNull(),
  monthUsd: doublePrecision('month_usd'),
  sharesResults: boolean('shares_results').notNull(),
  /** The day of the latest rows. */
  rowsMadeOn: date('rows_made_on'),
  /** Whether its Stremio was ever connected, without which it has no jobs. The first one's key may be in the environment. */
  setUp: boolean('set_up').notNull(),
}).as(sql`
  select h.id, h.name, h.month_usd, h.shares_results,
    (select max((r.created_at at time zone ${clockOf('r.household_id')})::date) from recommendation_runs r
      where r.household_id = h.id and r.outcome = 'succeeded') as rows_made_on,
    h.id = 1 or exists (select from stremio_connection s where s.household_id = h.id)
      or exists (select from recommendation_runs r where r.household_id = h.id) as set_up
  from households h`);

/** The open invitations, without their codes. */
export const systemInvitations = pgView('system_invitations', {
  id: integer('id').notNull(),
  name: text('name').notNull(),
  country: text('country').notNull(),
  monthUsd: doublePrecision('month_usd').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}).as(sql`select i.id, i.name, i.country, i.month_usd, i.expires_at from household_invitations i where i.expires_at > now()`);

/** By the month of the household's clock. A run whose cost is not known counts at its most, as for the limit (SPEC §10.4). */
export const systemHouseholdCosts = pgView('system_household_costs', {
  householdId: integer('household_id').notNull(),
  month: date('month').notNull(),
  usd: doublePrecision('usd').notNull(),
}).as(sql`
  select c.household_id, date_trunc('month', c.booked_at at time zone ${clockOf('c.household_id')})::date as month,
    sum(coalesce(c.cost_usd, c.most_usd)) as usd
  from household_costs c group by 1, 2`);

/**
 * How each job of a household last ended, and the day. None that is under way, and not the two that run as somebody
 * finishes a title, or adds one.
 */
export const systemHouseholdJobs = pgView('system_household_jobs', {
  householdId: integer('household_id').notNull(),
  jobName: text('job_name').notNull(),
  outcome: jobOutcome('outcome').notNull(),
  endedOn: date('ended_on').notNull(),
}).as(sql`
  select distinct on (r.household_id, r.job_name) r.household_id, r.job_name, r.outcome,
    (r.finished_at at time zone ${clockOf('r.household_id')})::date as ended_on
  from job_runs r
  where r.household_id is not null and r.outcome <> 'running' and r.job_name not in ('push right after', 'embed added')
  order by r.household_id, r.job_name, r.started_at desc, r.id desc`);

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** The jobs of no household: the latest run, how the latest that ended did, and when it last worked. */
export const systemJobs = pgView('system_jobs', {
  jobName: text('job_name').notNull(),
  outcome: jobOutcome('outcome').notNull(),
  startedAt: instant('started_at').notNull(),
  finishedAt: instant('finished_at'),
  endedOutcome: jobOutcome('ended_outcome'),
  succeededAt: instant('succeeded_at'),
}).as(sql`
  select j.job_name, l.outcome, l.started_at, l.finished_at, e.outcome as ended_outcome, s.finished_at as succeeded_at
  from (select distinct job_name from job_runs where household_id is null) j
  cross join lateral (select r.outcome, r.started_at, r.finished_at from job_runs r
    where r.household_id is null and r.job_name = j.job_name order by r.started_at desc, r.id desc limit 1) l
  left join lateral (select r.outcome from job_runs r
    where r.household_id is null and r.job_name = j.job_name and r.outcome <> 'running' order by r.started_at desc, r.id desc limit 1) e on true
  left join lateral (select max(r.finished_at) as finished_at from job_runs r
    where r.household_id is null and r.job_name = j.job_name and r.outcome = 'succeeded') s on true`);

/** What was asked for of the jobs of no household and has not started. */
export const systemRequests = pgView('system_requests', {
  jobName: text('job_name').notNull(),
  argument: text('argument').notNull(),
}).as(sql`select q.job_name, q.argument from job_requests q where q.household_id is null and q.started_at is null`);

/** The clock that the shared jobs run by, where it was saved in the app. */
export const systemClock = pgView('system_clock', { timezone: text('timezone') }).as(
  sql`select s.timezone from household_settings s where s.household_id = 1`,
);

export const systemResults = pgView('system_results', {
  id: integer('id').notNull(),
  householdId: integer('household_id').notNull(),
  strategy: strategyName('strategy').notNull(),
  source: strategySource('source').notNull(),
  version: text('version').notNull(),
  storedOn: date('stored_on').notNull(),
  tooFew: smallint('too_few').notNull(),
}).as(sql`select r.id, r.household_id, r.strategy, r.source, r.version, r.stored_on, r.too_few from strategy_results r`);

export const systemResultPeople = pgView('system_result_people', {
  resultId: integer('result_id').notNull(),
  person: smallint('person').notNull(),
  answers: integer('answers').notNull(),
  watches: integer('watches'),
}).as(sql`select p.result_id, p.person, p.answers, p.watches from strategy_result_people p`);

export const systemResultFigures = pgView('system_result_figures', {
  resultId: integer('result_id').notNull(),
  person: smallint('person').notNull(),
  measure: strategyMeasure('measure').notNull(),
  rowGroup: learnerRowGroup('row_group'),
  titleType: titleType('title_type'),
  engine: doublePrecision('engine').notNull(),
  strategy: doublePrecision('strategy').notNull(),
  low: doublePrecision('low'),
  high: doublePrecision('high'),
}).as(sql`
  select f.result_id, f.person, f.measure, f.row_group, f.title_type, f.engine::float8 as engine, f.strategy::float8 as strategy,
    f.low::float8 as low, f.high::float8 as high from strategy_result_figures f`);

export const systemResultPoints = pgView('system_result_points', {
  resultId: integer('result_id').notNull(),
  point: smallint('point').notNull(),
  passed: boolean('passed').notNull(),
}).as(sql`select p.result_id, p.point, p.passed from strategy_result_points p`);

import { sql } from 'drizzle-orm';
import { boolean, check, doublePrecision, integer, pgEnum, pgTable, smallint, text, timestamp } from 'drizzle-orm/pg-core';

// SPEC §10.8: what the admin saved in the app. Whatever is not here is as `config.json` has it

const region = /* SQL */ `'^[A-Z]{2}$'`;

// One row, a column for each setting that has one value
export const householdSettings = pgTable(
  'household_settings',
  {
    id: smallint('id').primaryKey().default(1),
    region: text('region'),
    language: text('language'),
    timezone: text('timezone'),
    // No paid run that was due before this is made up for (SPEC §10.4)
    timezoneChosenAt: timestamp('timezone_chosen_at', { withTimezone: true, precision: 3 }),
    rowShared: text('row_shared'),
    rowViewer: text('row_viewer'),
    rowSingle: text('row_single'),
    rowPicks: text('row_picks'),
    rowBecause: text('row_because'),
    rowPicked: text('row_picked'),
    categoryRunUsd: doublePrecision('category_run_usd'),
    categoryMonthUsd: doublePrecision('category_month_usd'),
    // Whether stralgo marks films as watched, and sends likes and loves (SPEC §4.4)
    stremioMarks: boolean('stremio_marks'),
    stremioLikes: boolean('stremio_likes'),
    // The household's application at Trakt, which wins over `TRAKT_CLIENT_ID` (SPEC §10.8). Public by Trakt's design
    traktClientId: text('trakt_client_id'),
  },
  (table) => [
    check('household_settings_one_row', sql`${table.id} = 1`),
    check('household_settings_region', sql`${table.region} ~ ${sql.raw(region)}`),
    check(
      'household_settings_not_empty',
      sql`'' not in (coalesce(${table.language}, '-'), coalesce(${table.timezone}, '-'), coalesce(${table.rowShared}, '-'), coalesce(${table.rowViewer}, '-'), coalesce(${table.rowSingle}, '-'), coalesce(${table.rowPicks}, '-'), coalesce(${table.rowBecause}, '-'), coalesce(${table.rowPicked}, '-'))`,
    ),
    check('household_settings_timezone_dated', sql`(${table.timezone} is null) = (${table.timezoneChosenAt} is null)`),
    check('household_settings_trakt_client_id', sql`${table.traktClientId} ~ ${sql.raw(`'^[A-Za-z0-9_-]{20,128}$'`)}`),
    check('household_settings_limits', sql`${table.categoryRunUsd} > 0 and ${table.categoryMonthUsd} > 0`),
  ],
);

// The release regions, in their order. None here: those of `config.json`
export const releaseRegions = pgTable(
  'release_regions',
  {
    position: integer('position').primaryKey(),
    region: text('region').notNull().unique(),
  },
  (table) => [check('release_regions_region', sql`${table.region} ~ ${sql.raw(region)}`)],
);

// The jobs that start a chain (SPEC §10.4)
export const chainHead = pgEnum('chain_head', [
  'sync',
  'ratings',
  'imdb-genres',
  'wiki-genres',
  'categories',
  'rebuild',
  'expand',
  'curator',
  'backup',
  'dossier-refresh',
  'push',
  'prune-lookups',
  'backfill',
  'experiments',
]);

// The time of a chain, under the name of the job that starts it
export const jobTimes = pgTable(
  'job_times',
  {
    job: chainHead('job').primaryKey(),
    at: text('at').notNull(),
    chosenAt: timestamp('chosen_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (table) => [check('job_times_at', sql`${table.at} ~ ${sql.raw(`'^([01][0-9]|2[0-3]):[0-5][0-9]$'`)}`)],
);

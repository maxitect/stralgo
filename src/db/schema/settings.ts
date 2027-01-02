import { sql } from 'drizzle-orm';
import { boolean, check, doublePrecision, integer, pgEnum, pgTable, pgView, primaryKey, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { aiChoices } from './ai.js';
import { formerKey, householdId, ofHousehold } from './households.js';

// SPEC §10.8: what the admin saved in the app. Whatever is not here is as `config.json` has it

const region = /* SQL */ `'^[A-Z]{2}$'`;

// One row, a column for each setting that has one value
export const householdSettings = pgTable(
  'household_settings',
  {
    id: formerKey(),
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
    householdId: householdId().primaryKey(),
  },
  (table) => [
    check('household_settings_region', sql`${table.region} ~ ${sql.raw(region)}`),
    check(
      'household_settings_not_empty',
      sql`'' not in (coalesce(${table.language}, '-'), coalesce(${table.timezone}, '-'), coalesce(${table.rowShared}, '-'), coalesce(${table.rowViewer}, '-'), coalesce(${table.rowSingle}, '-'), coalesce(${table.rowPicks}, '-'), coalesce(${table.rowBecause}, '-'), coalesce(${table.rowPicked}, '-'))`,
    ),
    check('household_settings_timezone_dated', sql`(${table.timezone} is null) = (${table.timezoneChosenAt} is null)`),
    check('household_settings_trakt_client_id', sql`${table.traktClientId} ~ ${sql.raw(`'^[A-Za-z0-9_-]{20,128}$'`)}`),
    check('household_settings_limits', sql`${table.categoryRunUsd} > 0 and ${table.categoryMonthUsd} > 0`),
    ofHousehold(),
  ],
);

// The release regions, in their order. None here: those of `config.json`
export const releaseRegions = pgTable(
  'release_regions',
  {
    position: integer('position').notNull(),
    region: text('region').notNull(),
    householdId: householdId(),
  },
  (table) => [
    check('release_regions_region', sql`${table.region} ~ ${sql.raw(region)}`),
    ofHousehold(),
    primaryKey({ columns: [table.householdId, table.position] }),
    unique('release_regions_household_region_unique').on(table.householdId, table.region),
  ],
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
    job: chainHead('job').notNull(),
    at: text('at').notNull(),
    chosenAt: timestamp('chosen_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    householdId: householdId(),
  },
  (table) => [
    check('job_times_at', sql`${table.at} ~ ${sql.raw(`'^([01][0-9]|2[0-3]):[0-5][0-9]$'`)}`),
    ofHousehold(),
    primaryKey({ columns: [table.householdId, table.job] }),
  ],
);

// SPEC §10.3: the settings of the whole instance are stored with the first household's, which no other household can read.
// These views have their owner's rights, go past the policies and show nothing but what is the instance's. The app may
// only read them, and the system admin's role writes through them: the option keeps out a row that they would not show
const ofInstance = { checkOption: 'cascaded' } as const;

export const instanceSettings = pgView('instance_settings').with(ofInstance).as((qb) =>
  qb
    .select({
      language: householdSettings.language,
      categoryRunUsd: householdSettings.categoryRunUsd,
      categoryMonthUsd: householdSettings.categoryMonthUsd,
    })
    .from(householdSettings)
    .where(sql`${householdSettings.householdId} = 1`),
);

/** Whether the titles are sorted into categories, and by whom. */
export const instanceAiChoices = pgView('instance_ai_choices').with(ofInstance).as((qb) =>
  qb
    .select({ feature: aiChoices.feature, enabled: aiChoices.enabled, provider: aiChoices.provider, chosenAt: aiChoices.chosenAt })
    .from(aiChoices)
    .where(sql`${aiChoices.householdId} = 1 and ${aiChoices.feature} = 'categories'`),
);

/** The chains that the instance runs once, whatever the number of households (SPEC §10.4). */
export const instanceChains = [
  'ratings',
  'imdb-genres',
  'wiki-genres',
  'categories',
  'expand',
  'backup',
  'prune-lookups',
  'backfill',
] as const satisfies readonly (typeof chainHead.enumValues)[number][];

/** Their times. */
export const instanceJobTimes = pgView('instance_job_times').with(ofInstance).as((qb) =>
  qb
    .select({ job: jobTimes.job, at: jobTimes.at, chosenAt: jobTimes.chosenAt })
    .from(jobTimes)
    .where(sql`${jobTimes.householdId} = 1 and ${jobTimes.job} in (${sql.raw(instanceChains.map((job) => `'${job}'`).join(', '))})`),
);

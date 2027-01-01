import { sql } from 'drizzle-orm';
import { check, integer, pgEnum, pgTable, text, timestamp, unique, foreignKey } from 'drizzle-orm/pg-core';
import { aiProvider } from './ai.js';
import { curatorRuns } from './curator.js';
import { viewers } from './viewers.js';
import { householdId, ofHousehold } from './households.js';

export const dossierSource = pgEnum('dossier_source', ['draft', 'manual', 'curator', 'refresh']);

// SPEC §7.4. Append-only: a trigger rejects UPDATE and DELETE
export const tasteDossiers = pgTable(
  'taste_dossiers',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    // Null for the shared dossier
    viewerId: integer('viewer_id'),
    version: integer('version').notNull(),
    body: text('body').notNull(),
    note: text('note').notNull(),
    // What only people write ("only together"). Each version carries it on, and no job changes it
    householdNotes: text('household_notes').notNull().default(''),
    source: dossierSource('source').notNull(),
    // The run that wrote a `curator` version
    curatorRunId: integer('curator_run_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    householdId: householdId(),
  },
  (table) => [
    // The shared dossier has no viewer, and its versions are unique too
    unique().on(table.viewerId, table.version).nullsNotDistinct(),
    unique('taste_dossiers_household_viewer_id_version_unique').on(table.householdId, table.viewerId, table.version).nullsNotDistinct(),
    check('taste_dossiers_version_check', sql`${table.version} > 0`),
    // A blank version would replace the current one and leave the brief without a dossier
    check('taste_dossiers_body_check', sql`${table.body} ~ '[^[:space:]]'`),
    // A hand edit may go without a note
    check('taste_dossiers_note_check', sql`${table.source} <> 'curator' or ${table.note} ~ '[^[:space:]]'`),
    check('taste_dossiers_run_check', sql`(${table.source} = 'curator') = (${table.curatorRunId} is not null)`),
    ofHousehold(),
    foreignKey({
      name: 'taste_dossiers_curator_run_id_household_fk',
      columns: [table.householdId, table.curatorRunId],
      foreignColumns: [curatorRuns.householdId, curatorRuns.id],
    }),
    foreignKey({
      name: 'taste_dossiers_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

// One paid attempt of the `dossier-refresh` job on one subject. It is written before the call, so that a run that dies
// is not paid for again the same day
export const dossierRefreshes = pgTable(
  'dossier_refreshes',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    // Null for the shared dossier
    viewerId: integer('viewer_id'),
    // Who was asked: only the API's tokens are billed
    provider: aiProvider('provider').notNull().default('api'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    // Why no version was saved
    error: text('error'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    householdId: householdId(),
  },
  (table) => [
    check('dossier_refreshes_finished_check', sql`${table.error} is null or ${table.finishedAt} is not null`),
    check('dossier_refreshes_jev_check', sql`${table.provider}::text <> 'jev'`),
    check('dossier_refreshes_tokens_check', sql`${table.inputTokens} >= 0 and ${table.outputTokens} >= 0`),
    ofHousehold(),
    foreignKey({
      name: 'dossier_refreshes_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

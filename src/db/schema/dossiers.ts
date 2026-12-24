import { sql } from 'drizzle-orm';
import { check, integer, pgEnum, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { curatorRuns } from './curator.js';
import { viewers } from './viewers.js';

export const dossierSource = pgEnum('dossier_source', ['draft', 'manual', 'curator']);

// SPEC §7.4. Append-only: a trigger rejects UPDATE and DELETE
export const tasteDossiers = pgTable(
  'taste_dossiers',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    // Null for the shared dossier
    viewerId: integer('viewer_id').references(() => viewers.id),
    version: integer('version').notNull(),
    body: text('body').notNull(),
    note: text('note').notNull(),
    source: dossierSource('source').notNull(),
    // The run that wrote a `curator` version
    curatorRunId: integer('curator_run_id').references(() => curatorRuns.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // The shared dossier has no viewer, and its versions are unique too
    unique().on(table.viewerId, table.version).nullsNotDistinct(),
    check('taste_dossiers_version_check', sql`${table.version} > 0`),
    // A blank version would replace the current one and leave the brief without a dossier
    check('taste_dossiers_body_check', sql`${table.body} ~ '[^[:space:]]'`),
    // A hand edit may go without a note
    check('taste_dossiers_note_check', sql`${table.source} <> 'curator' or ${table.note} ~ '[^[:space:]]'`),
    check('taste_dossiers_run_check', sql`(${table.source} = 'curator') = (${table.curatorRunId} is not null)`),
  ],
);

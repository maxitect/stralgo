import { sql } from 'drizzle-orm';
import { check, integer, pgEnum, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';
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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // The shared dossier has no viewer, and its versions are unique too
    unique().on(table.viewerId, table.version).nullsNotDistinct(),
    check('taste_dossiers_version_check', sql`${table.version} > 0`),
    check('taste_dossiers_body_check', sql`${table.body} <> ''`),
  ],
);

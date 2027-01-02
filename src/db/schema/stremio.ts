import { sql } from 'drizzle-orm';
import { check, pgTable, timestamp } from 'drizzle-orm/pg-core';
import { bytea } from './bytea.js';
import { formerKey, householdId, ofHousehold } from './households.js';

// SPEC §10.5: the key of the account connected in the app, encrypted with AES-256-GCM. No row: none was connected
export const stremioConnection = pgTable(
  'stremio_connection',
  {
    id: formerKey(),
    nonce: bytea('nonce').notNull(),
    ciphertext: bytea('ciphertext').notNull(),
    authTag: bytea('auth_tag').notNull(),
    connectedAt: timestamp('connected_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    householdId: householdId().primaryKey(),
  },
  (table) => [
    check(
      'stremio_connection_encrypted',
      sql`octet_length(${table.nonce}) = 12 and octet_length(${table.authTag}) = 16 and octet_length(${table.ciphertext}) > 0`,
    ),
    ofHousehold(),
  ],
);

import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, timestamp, foreignKey } from 'drizzle-orm/pg-core';
import { bytea } from './bytea.js';
import { outsideSources } from './outside.js';
import { householdId, ofHousehold } from './households.js';

const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

// SPEC §10.5: the tokens of a connected account, each encrypted with AES-256-GCM and bound to its source's id
export const traktConnections = pgTable(
  'trakt_connections',
  {
    sourceId: integer('source_id').primaryKey(),
    accessNonce: bytea('access_nonce').notNull(),
    accessCiphertext: bytea('access_ciphertext').notNull(),
    accessAuthTag: bytea('access_auth_tag').notNull(),
    refreshNonce: bytea('refresh_nonce').notNull(),
    refreshCiphertext: bytea('refresh_ciphertext').notNull(),
    refreshAuthTag: bytea('refresh_auth_tag').notNull(),
    /** The redirect address of the sign-in, which each renewal names. Null: signed in with a code. */
    redirectUri: text('redirect_uri'),
    /** When the access token ends. */
    expiresAt: time('expires_at').notNull(),
    /** The latest play read, and when the history was last read whole. */
    historyReadTo: time('history_read_to'),
    wholeReadAt: time('whole_read_at'),
    /** Since when Trakt refuses the tokens, and only a new sign-in helps. */
    signInAgainSince: time('sign_in_again_since'),
    householdId: householdId(),
  },
  (table) => [
    check(
      'trakt_connections_encrypted',
      sql`octet_length(${table.accessNonce}) = 12 and octet_length(${table.accessAuthTag}) = 16 and octet_length(${table.accessCiphertext}) > 0
        and octet_length(${table.refreshNonce}) = 12 and octet_length(${table.refreshAuthTag}) = 16 and octet_length(${table.refreshCiphertext}) > 0`,
    ),
    ofHousehold(),
    foreignKey({
      name: 'trakt_connections_source_id_household_fk',
      columns: [table.householdId, table.sourceId],
      foreignColumns: [outsideSources.householdId, outsideSources.id],
    }).onDelete('cascade'),
  ],
);

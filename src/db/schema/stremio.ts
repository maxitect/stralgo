import { sql } from 'drizzle-orm';
import { check, customType, pgTable, smallint, timestamp } from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

// SPEC §10.5: the key of the account connected in the app, encrypted with AES-256-GCM. No row: none was connected
export const stremioConnection = pgTable(
  'stremio_connection',
  {
    id: smallint('id').primaryKey().default(1),
    nonce: bytea('nonce').notNull(),
    ciphertext: bytea('ciphertext').notNull(),
    authTag: bytea('auth_tag').notNull(),
    connectedAt: timestamp('connected_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (table) => [
    check('stremio_connection_one_row', sql`${table.id} = 1`),
    check(
      'stremio_connection_encrypted',
      sql`octet_length(${table.nonce}) = 12 and octet_length(${table.authTag}) = 16 and octet_length(${table.ciphertext}) > 0`,
    ),
  ],
);

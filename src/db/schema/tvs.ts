import { sql } from 'drizzle-orm';
import { boolean, check, inet, integer, macaddr, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { bytea } from './bytea.js';
import { householdId, ofHousehold } from './households.js';

// SPEC §8.3, "Open on the TV": the TVs that were paired, each with its key, encrypted as Stremio's is (SPEC §10.5)
export const tvs = pgTable(
  'tvs',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    name: text('name').notNull(),
    address: inet('address').notNull(),
    // SHA-256 of the certificate it showed when it was paired. Null: it was paired on the port without TLS
    certificate: text('certificate'),
    nonce: bytea('nonce').notNull(),
    ciphertext: bytea('ciphertext').notNull(),
    authTag: bytea('auth_tag').notNull(),
    // What a wake-up packet names, where the TV told
    wiredMac: macaddr('wired_mac'),
    wifiMac: macaddr('wifi_mac'),
    // What the admin saw at a trial: whether Stremio showed the title, or only itself. Null: not tried
    opensTitles: boolean('opens_titles'),
    pairedAt: timestamp('paired_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    householdId: householdId(),
  },
  (table) => [
    // A call to a TV goes into the home the server stands in (SPEC §8.3)
    check('tvs_first_household', sql`${table.householdId} = 1`),
    check('tvs_name', sql`length(${table.name}) between 1 and 60`),
    check(
      'tvs_private_address',
      sql`family(${table.address}) = 4 and masklen(${table.address}) = 32 and (${table.address} << '10.0.0.0/8' or ${table.address} << '172.16.0.0/12' or ${table.address} << '192.168.0.0/16')`,
    ),
    check('tvs_certificate', sql`${table.certificate} ~ '^([0-9A-F]{2}:){31}[0-9A-F]{2}$'`),
    check(
      'tvs_encrypted',
      sql`octet_length(${table.nonce}) = 12 and octet_length(${table.authTag}) = 16 and octet_length(${table.ciphertext}) > 0`,
    ),
    ofHousehold(),
    unique('tvs_household_address_unique').on(table.householdId, table.address),
  ],
);

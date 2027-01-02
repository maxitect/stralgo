import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgEnum, pgPolicy, pgTable, text, timestamp, uniqueIndex, unique, foreignKey } from 'drizzle-orm/pg-core';
import { viewers } from './viewers.js';
import { householdId, householdIdOrNone, ofHousehold } from './households.js';

// SPEC §10.3: the tables of the sign-in library. Their ids, the columns stralgo never reads and the made-up
// email address are the shape it asks for. Property names are the names it knows the columns by
const time = (name: string) => timestamp(name, { withTimezone: true });
const created = () => time('created_at').notNull().defaultNow();
const updated = () => time('updated_at').notNull().defaultNow();

/** When a person is notified (SPEC §8.3). */
export const pushWhen = pgEnum('push_when', ['next_morning', 'right_after']);

/** The role of the account that runs the instance and belongs to no household (SPEC §8.3). */
export const SYSTEM = 'system';

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    createdAt: created(),
    updatedAt: updated(),
    username: text('username').notNull().unique(),
    displayUsername: text('display_username'),
    role: text('role').notNull().default('user'),
    banned: boolean('banned').default(false),
    banReason: text('ban_reason'),
    banExpires: time('ban_expires'),
    // Whose pages the account answers on: at most one viewer, and at most one account to a viewer
    viewerId: integer('viewer_id').unique(),
    // What was watched before is not in the account's notification centre: the day it got one, so that a new account
    // does not start with everyone's past
    notificationsFrom: time('notifications_from').notNull().defaultNow(),
    pushWhen: pushWhen('push_when').notNull().default('next_morning'),
    /** Set by the person alone (SPEC §8.3): the admin may then answer for their viewer. */
    adminMayAnswer: boolean('admin_may_answer').notNull().default(false),
    /** When they were shown what is kept and who can read it. An invited household's account is, before anything else (SPEC §8.3). */
    toldAt: time('told_at'),
    /** None for the system admin alone, whom no household's connection reaches. */
    householdId: householdIdOrNone(),
  },
  (table) => [
    check(
      'users_household_or_system',
      sql`(${table.role} = ${sql.raw(`'${SYSTEM}'`)}) = (${table.householdId} is null) and (${table.householdId} is not null or ${table.viewerId} is null)`,
    ),
    uniqueIndex('users_one_system_admin')
      .on(table.role)
      .where(sql`${table.role} = ${sql.raw(`'${SYSTEM}'`)}`),
    uniqueIndex('users_one_admin_of_household')
      .on(table.householdId, table.role)
      .where(sql`${table.role} = 'admin'`),
    ofHousehold(),
    unique('users_household_id_unique').on(table.householdId, table.id),
    foreignKey({
      name: 'users_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

const userId = () =>
  text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/** The sign-in library's tables have no household of their own: the account says whose they are. */
const ofUser = () => pgPolicy('of_household', { using: sql`exists (select 1 from users where users.id = user_id)` });

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    expiresAt: time('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: created(),
    updatedAt: updated(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: userId(),
    impersonatedBy: text('impersonated_by'),
  },
  (table) => [index().on(table.userId), ofUser()],
);

/** The library's `account`: what a user signs in with, here a password hash. */
export const credentials = pgTable(
  'credentials',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: userId(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: time('access_token_expires_at'),
    refreshTokenExpiresAt: time('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: created(),
    updatedAt: updated(),
  },
  (table) => [index().on(table.userId), ofUser()],
);

export const verifications = pgTable(
  'verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: time('expires_at').notNull(),
    createdAt: created(),
    updatedAt: updated(),
  },
  (table) => [index().on(table.identifier)],
);

/** A link that makes one account for one viewer. Using it deletes the row. Only a hash of its code is kept. */
export const invites = pgTable(
  'invites',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    codeHash: text('code_hash').notNull().unique(),
    viewerId: integer('viewer_id').notNull().unique(),
    expiresAt: time('expires_at').notNull(),
    createdAt: created(),
    householdId: householdId(),
  },
  (table) => [
    ofHousehold(),
    foreignKey({
      name: 'invites_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

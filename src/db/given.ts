import { and, eq, type SQL, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { users } from './schema/index.js';

type Answers = { viewerId: PgColumn; givenBy: PgColumn };

/**
 * A stored answer that is the viewer's own word (SPEC §8.3): they have an account, nobody gave it for them and it says
 * something. Nobody else writes over it or takes it back.
 */
export const ownWord = (table: Answers, skipped: SQL): SQL =>
  and(
    sql`${table.givenBy} is null`,
    sql`not (${skipped})`,
    sql`exists (select 1 from ${users} where ${eq(users.viewerId, table.viewerId)})`,
  )!;

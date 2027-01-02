import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { type createDb, instanceDb } from './index.js';
import { grantAppRole, grantSystemRole, makeAppRole, makeSystemRole } from './role.js';

/**
 * Applies pending migrations, and gives the roles their rights (SPEC §10.3). drizzle-kit is a dev dependency, so the
 * image migrates with this.
 */
export async function migrateDb(db: ReturnType<typeof createDb> = instanceDb()): Promise<void> {
  // First, so that a user who may not make it is told before anything changes
  await makeAppRole(db);
  await makeSystemRole(db);
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
  await grantAppRole(db);
  await grantSystemRole(db);
}

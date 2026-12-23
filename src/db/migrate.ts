import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { getDb } from './index.js';

/** Applies pending migrations. drizzle-kit is a dev dependency, so the image migrates with this. */
export const migrateDb = () =>
  migrate(getDb(), { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });

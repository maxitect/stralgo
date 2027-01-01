// pnpm db:migrate: as the app does at its start, so that a database of development has the app's role too
import { closeDb } from '../src/db/index.js';
import { migrateDb } from '../src/db/migrate.js';

await migrateDb();
await closeDb();
console.log('Migrated');

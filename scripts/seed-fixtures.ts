// Loads the synthetic Stremio library into `titles` and `library_items`. Running it again changes nothing.
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { closeDb, getDb } from '../src/db/index.js';
import { libraryItems, titles, titleType } from '../src/db/schema/index.js';
import { isImdbId, toLibraryRow } from '../src/jobs/library-row.js';
import { libraryItemSchema } from '../src/sources/stremio.js';

const fixture = new URL('../fixtures/stremio/library.json', import.meta.url);
const items = z
  .array(libraryItemSchema)
  .parse(JSON.parse(readFileSync(fixture, 'utf8')))
  .filter((item) => isImdbId(item._id));

await getDb().transaction(async (tx) => {
  await tx
    .insert(titles)
    .values(items.map((item) => ({ imdbId: item._id, name: item.name, type: z.enum(titleType.enumValues).parse(item.type) })))
    .onConflictDoNothing();
  await tx.insert(libraryItems).values(items.map(toLibraryRow)).onConflictDoNothing();
});
await closeDb();
console.log(`Seeded ${items.length} library items`);

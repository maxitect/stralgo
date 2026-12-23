import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { isImdbId, toLibraryRow } from './jobs/library-row.js';
import { libraryItemSchema } from './sources/stremio.js';

/** A Stremio library file as `library_snapshots` rows, non-IMDb ids left out. For tests. */
export const loadLibraryRows = (path: string) =>
  z
    .array(libraryItemSchema)
    .parse(JSON.parse(readFileSync(path, 'utf8')))
    .filter((item) => isImdbId(item._id))
    .map(toLibraryRow);

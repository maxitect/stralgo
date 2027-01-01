// How well a Netflix viewing activity file matches (SPEC §4.7), writing nothing to the database.
//   pnpm netflix:check [file]
// Without a file it takes the one CSV under `.private/netflix/`. It prints figures alone, and writes a seeded sample of
// the matches, with their names, to `.private/netflix/sample-50.md`.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { closeDb, FIRST_HOUSEHOLD, householdDb } from '../src/db/index.js';
import { errorMessage } from '../src/error-message.js';
import { checkNetflix } from '../src/jobs/netflix-check.js';

// What these measure is the first household's
const db = householdDb(FIRST_HOUSEHOLD);

const FOLDER = join('.private', 'netflix');
const OUT = join(FOLDER, 'sample-50.md');

function onlyFile() {
  let files: string[] = [];
  try {
    files = readdirSync(FOLDER).filter((name) => name.toLowerCase().endsWith('.csv'));
  } catch {
    // No folder is no file
  }
  if (files.length !== 1) throw new Error(`${FOLDER} holds ${files.length} CSV files: name the one to check`);
  return join(FOLDER, files[0]!);
}

try {
  const { figures, sample, drawn } = await checkNetflix(db, readFileSync(process.argv[2] ?? onlyFile(), 'utf8'));
  console.log(figures.join('\n'));
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(OUT, sample);
  console.log(`A sample of ${drawn} matches is in ${OUT}. Mark the wrong ones; quote none of it elsewhere.`);
} catch (error) {
  console.error(errorMessage(error));
  process.exitCode = 1;
} finally {
  await closeDb();
}

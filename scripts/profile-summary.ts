// Prints the size of each viewer's profile (SPEC §5.3), as counts only. `--anonymise` numbers the viewers in
// configuration order instead of naming them. Reads only.
import { existsSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { closeDb, FIRST_HOUSEHOLD, householdDb } from '../src/db/index.js';
import { loadProfileInputs } from '../src/db/profile-inputs.js';
import { buildProfile } from '../src/engine/profile.js';

// What these measure is the first household's
const db = householdDb(FIRST_HOUSEHOLD);

if (existsSync('.env')) process.loadEnvFile('.env');
const anonymise = process.argv.includes('--anonymise');
const stored = await loadProfileInputs(db);
// `viewers` is empty until the app first starts. No audience or mark can name a viewer then, so any id serves
const viewers = stored.viewers.length ? stored.viewers : loadConfig().viewers.map((viewer, id) => ({ ...viewer, id }));
const inputs = { ...stored, viewers };
const today = new Date();

inputs.viewers.forEach((viewer, index) => {
  const { exemplars, antiExemplars, clusters } = buildProfile(viewer, inputs, today);
  const sizes = clusters.map((cluster) => cluster.titleIds.length).join(', ') || 'none';
  console.log(
    `${anonymise ? `viewer-${index + 1}` : viewer.slug}: ${exemplars.length} exemplars, ` +
      `${antiExemplars.length} anti-exemplars, k=${clusters.length}, cluster sizes: ${sizes}`,
  );
});
await closeDb();

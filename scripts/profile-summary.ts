// Prints the size of each viewer's profile (SPEC §5.3), as counts only. `--anonymise` numbers the viewers in
// configuration order instead of naming them.
import { existsSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { closeDb } from '../src/db/index.js';
import { loadProfileInputs } from '../src/db/profile-inputs.js';
import { ensureViewers } from '../src/db/viewers.js';
import { buildProfile } from '../src/engine/profile.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const anonymise = process.argv.includes('--anonymise');
await ensureViewers(loadConfig());
const inputs = await loadProfileInputs();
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

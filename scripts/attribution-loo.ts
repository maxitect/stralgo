// Leave-one-out of the attribution engine (SPEC §5.4) on the manual labels, as counts and percentages only. Viewers are
// numbered in configuration order. Reads only.
import { existsSync } from 'node:fs';
import { closeDb } from '../src/db/index.js';
import { loadProfileInputs } from '../src/db/profile-inputs.js';
import { accuracyAt, leaveOneOut } from '../src/engine/attribution.js';
import { params } from '../src/engine/params.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const inputs = await loadProfileInputs();
await closeDb();

const viewerIds = inputs.viewers.map(({ id }) => id);
const cases = leaveOneOut(inputs, new Date());
const percent = (share: number | undefined) => (share === undefined ? '-' : `${(100 * share).toFixed(1)}%`);
const row = (cells: (string | number)[]) => console.log(cells.map((cell) => String(cell).padEnd(30)).join('').trimEnd());

console.log(`${cases.length} manually labelled titles with a vector\n`);
const thresholds = [0, 0.1, 0.25, 0.4, 0.5, 0.6, 0.7, params.attribution_confidence, 0.8, 0.9];
row(['confidence', 'answered', 'coverage', 'accuracy']);
for (const threshold of [...new Set(thresholds)].sort((a, b) => a - b)) {
  const { answered, coverage, accuracy } = accuracyAt(cases, threshold);
  const mark = threshold === params.attribution_confidence ? ' (attribution_confidence)' : '';
  row([`${threshold.toFixed(2)}${mark}`, answered, percent(coverage), percent(accuracy)]);
}

// The answer to beat: a title labelled for every viewer is right when the engine does no work at all
const everyone = cases.map((one) => ({ ...one, viewerIds, confidence: 1 }));
console.log(`\nAlways answering every viewer: accuracy ${percent(accuracyAt(everyone, 1).accuracy)}, coverage 100.0%`);

console.log('\nBy true audience, at any confidence and at attribution_confidence');
row(['audience', 'titles', 'accuracy', 'coverage', 'accuracy when covered']);
for (const [key, group] of [...Map.groupBy(cases, (one) => one.truth.join())].sort()) {
  const ids = key.split(',').map(Number);
  const name =
    ids.length === viewerIds.length ? 'every viewer' : ids.map((id) => `viewer-${viewerIds.indexOf(id) + 1}`).join('+');
  const confident = accuracyAt(group, params.attribution_confidence);
  row([name, group.length, percent(accuracyAt(group, 0).accuracy), percent(confident.coverage), percent(confident.accuracy)]);
}

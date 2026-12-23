import { withJobRun } from '../db/job-run.js';
import { enrich } from './enrich.js';
import { expand } from './expand.js';
import { rebuild } from './rebuild.js';
import { spikeImdb } from './spike-imdb.js';
import { sync } from './sync.js';

const registered: Record<string, Parameters<typeof withJobRun>[1]> = {
  enrich,
  expand,
  rebuild,
  'spike-imdb': spikeImdb,
  sync,
};

export const jobs: Record<string, () => Promise<void>> = Object.fromEntries(
  Object.entries(registered).map(([name, job]) => [name, () => withJobRun(name, job)]),
);

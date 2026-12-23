import { withJobRun } from '../db/job-run.js';
import { spikeImdb } from './spike-imdb.js';
import { sync } from './sync.js';

const registered: Record<string, Parameters<typeof withJobRun>[1]> = { 'spike-imdb': spikeImdb, sync: () => sync() };

export const jobs: Record<string, () => Promise<void>> = Object.fromEntries(
  Object.entries(registered).map(([name, job]) => [name, () => withJobRun(name, job)]),
);

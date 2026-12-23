import { withJobRun } from '../db/job-run.js';
import { spikeImdb } from './spike-imdb.js';

const registered: Record<string, Parameters<typeof withJobRun>[1]> = { 'spike-imdb': spikeImdb };

export const jobs: Record<string, () => Promise<void>> = Object.fromEntries(
  Object.entries(registered).map(([name, job]) => [name, () => withJobRun(name, job)]),
);

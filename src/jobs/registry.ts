import { spikeImdb } from './spike-imdb.js';

export const jobs: Record<string, () => Promise<void>> = { 'spike-imdb': spikeImdb };

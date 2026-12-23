// Spike S3 (PLAN M0), throwaway: the ratings job (T015) replaces it. Streams the dataset and reports the cost.
import { fetchRatings, readRatings } from '../sources/imdb.js';

export async function spikeImdb(): Promise<void> {
  const started = performance.now();
  const source = await fetchRatings();
  let compressed = 0;
  source.on('data', (chunk: Buffer) => (compressed += chunk.length));
  let rows = 0;
  const ratings = readRatings(source);
  while (!(await ratings.next()).done) rows++;
  console.log(`rows: ${rows}`);
  console.log(`compressed bytes: ${compressed}`);
  console.log(`seconds: ${((performance.now() - started) / 1000).toFixed(1)}`);
  console.log(`peak RSS: ${Math.round(process.resourceUsage().maxRSS / 1024)} MiB`);
}

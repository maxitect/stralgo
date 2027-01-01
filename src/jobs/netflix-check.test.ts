import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { externalIdsSchema, moviePageSchema, seriesPageSchema } from '../sources/tmdb.js';
import { checkNetflix, SAMPLE } from './netflix-check.js';

const db = useTestDb();

beforeEach(async () => {
  const config = join(await mkdtemp(join(tmpdir(), 'stralgo-netflix-')), 'config.json');
  writeFileSync(config, JSON.stringify({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' }));
  vi.stubEnv('CONFIG_PATH', config);
  vi.stubEnv('TMDB_API_KEY', 'test-key');
});

const page = (results: object[]) => ({ page: 1, total_pages: 1, total_results: results.length, results });
const file = readFileSync('fixtures/netflix/viewing-activity.csv', 'utf8');

const client = () => ({
  searchMovies: vi.fn(async (query: string) =>
    moviePageSchema.parse(page(query.startsWith('Orbit') ? [{ id: 1, title: query, release_date: '2001-01-01', popularity: 1 }] : [])),
  ),
  searchSeries: vi.fn(async (query: string) =>
    seriesPageSchema.parse(
      page(query === 'The Salt Road' ? [{ id: 2, name: query, first_air_date: '2001-01-01', popularity: 1 }] : []),
    ),
  ),
  fetchExternalIds: vi.fn(async () => externalIdsSchema.parse({ id: 1, imdb_id: 'tt9900001' })),
  fetchSeasonList: vi.fn(),
  fetchSeasons: vi.fn(),
  fetchSeriesMeta: vi.fn(),
});

describe('the check of a viewing activity file', () => {
  it('gives the shares of films and shows, a sample with the names, and writes nothing', async () => {
    const { figures, sample, drawn } = await checkNetflix(db, file, client());
    expect(figures).toContain('films: 3 of 5 matched (60.0%)');
    expect(figures).toContain('shows: 1 of 10 matched (10.0%)');
    expect(figures).toContain('all: 4 of 15 matched (26.7%)');
    expect(figures.join('\n')).not.toMatch(/Orbit|Salt Road/);
    expect(drawn).toBe(4);
    expect(sample).toContain('| The Salt Road | series | The Salt Road | 2001 | series | |');
    expect(await db.$count(titles)).toBe(0);
  });

  it('draws the same sample each time', async () => {
    const many = ['Title,Date', ...Array.from({ length: 80 }, (_, n) => `"Orbit ${n}","01/02/2025"`)].join('\n');
    const first = await checkNetflix(db, many, client());
    expect(first.drawn).toBe(SAMPLE);
    expect(first.sample.trim().split('\n')).toHaveLength(SAMPLE + 2);
    expect((await checkNetflix(db, many, client())).sample).toBe(first.sample);
  });

  it('gives no figures where TMDB does not answer', async () => {
    const tmdb = client();
    tmdb.searchMovies.mockRejectedValue(new Error('TMDB /search/movie returned HTTP 401'));
    await expect(checkNetflix(db, file, tmdb)).rejects.toThrow('there are no figures');
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  fetchMovie,
  findByImdbId,
  externalIdsSchema,
  findSchema,
  movieSchema,
  moviePageSchema,
  seriesSchema,
  seriesPageSchema,
} from './tmdb.js';

const dir = 'fixtures/tmdb';
const files = readdirSync(dir);
const read = (file: string): unknown => JSON.parse(readFileSync(`${dir}/${file}`, 'utf8'));
const matching = (pattern: RegExp) => files.filter((file) => pattern.test(file));

const kinds = [
  ['find', /^find-tt\d+\.json$/, findSchema],
  ['film details', /^movie-\d+\.json$/, movieSchema],
  ['series details', /^tv-\d+\.json$/, seriesSchema],
  ['film lists', /^movie-\d+-(recommendations|similar)\.json$/, moviePageSchema],
  ['external ids', /^(movie|tv)-\d+-external_ids\.json$/, externalIdsSchema],
  ['series lists', /^tv-\d+-(recommendations|similar)\.json$/, seriesPageSchema],
] as const;

describe('recorded responses', () => {
  test('every fixture belongs to a schema', () => {
    expect(kinds.flatMap(([, pattern]) => matching(pattern)).sort()).toEqual([...files].sort());
  });

  test.each(kinds)('%s parse', (_, pattern, schema) => {
    expect(matching(pattern).length).toBeGreaterThan(0);
    for (const file of matching(pattern)) {
      expect(schema.safeParse(read(file)).error, file).toBeUndefined();
    }
  });

  test('keeps a runtime for a series with no episode run time', () => {
    const series = matching(/^tv-\d+\.json$/).map((file) => seriesSchema.parse(read(file)));
    const bare = series.filter((entry) => !entry.episode_run_time.length);
    expect(bare.length).toBeGreaterThan(0);
    expect(bare.every((entry) => entry.last_episode_to_air?.runtime)).toBe(true);
  });

  test('reads an empty date as unknown', () => {
    const [file = ''] = matching(/^movie-\d+\.json$/);
    const recorded = movieSchema.loose().parse(read(file));
    expect(movieSchema.parse({ ...recorded, release_date: '' }).release_date).toBeNull();
  });
});

describe('requests', () => {
  const request = { apiKey: 'dummy-key', language: 'fr-FR', region: 'FR' };
  afterEach(() => vi.unstubAllGlobals());
  const respond = (...responses: Response[]) => {
    const stub = vi.fn<typeof fetch>();
    for (const response of responses) stub.mockResolvedValueOnce(response);
    vi.stubGlobal('fetch', stub);
    return stub;
  };
  const [findFile = ''] = matching(/^find-/);
  const found = () => new Response(JSON.stringify(read(findFile)));
  const asked = (stub: ReturnType<typeof respond>) => new URL(String(stub.mock.calls[0]?.[0]));

  test('takes the language and region from the caller', async () => {
    const stub = respond(found());
    await findByImdbId('tt0000001', request);
    expect(asked(stub).pathname).toBe('/3/find/tt0000001');
    expect(Object.fromEntries(asked(stub).searchParams)).toEqual({
      external_source: 'imdb_id',
      language: 'fr-FR',
      region: 'FR',
      api_key: 'dummy-key',
    });
  });

  test('appends everything a film needs to one request', async () => {
    const [file = ''] = matching(/^movie-\d+\.json$/);
    const stub = respond(new Response(JSON.stringify(read(file))));
    await fetchMovie(1, request);
    expect(asked(stub).searchParams.get('append_to_response')).toBe('keywords,credits,release_dates,external_ids');
    expect(stub).toHaveBeenCalledOnce();
  });

  test('tries again after a 429', async () => {
    const stub = respond(new Response('', { status: 429, headers: { 'retry-after': '0.01' } }), found());
    await expect(findByImdbId('tt0000001', request)).resolves.toBeDefined();
    expect(stub).toHaveBeenCalledTimes(2);
  });

  test('keeps the key out of an HTTP error', async () => {
    respond(new Response('', { status: 401 }));
    const error = await findByImdbId('tt0000001', request).catch((reason: unknown) => String(reason));
    expect(error).toContain('HTTP 401');
    expect(error).not.toContain('dummy-key');
  });
});

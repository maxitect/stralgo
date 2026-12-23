import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { describe, expect, test, vi } from 'vitest';
import { fetchRatings, readRatings } from './imdb.js';

const sample = readFileSync('fixtures/imdb/title.ratings.sample.tsv', 'utf8');
// Small chunks, so that rows are split between them
const chunked = (bytes: Buffer) =>
  Readable.from(Array.from({ length: Math.ceil(bytes.length / 64) }, (_, i) => bytes.subarray(i * 64, i * 64 + 64)));
async function collect(source: Readable) {
  const rows = [];
  for await (const row of readRatings(source)) rows.push(row);
  return rows;
}
const read = (tsv: string) => collect(chunked(gzipSync(tsv)));
const fixture = (name: string) => readFileSync(`fixtures/imdb/title.ratings${name}.tsv.gz`);

describe('readRatings', () => {
  test('reads every row of the sample', async () => {
    const rows = await read(sample);
    expect(rows).toHaveLength(199);
    expect(rows[0]).toEqual({ tconst: 'tt0000000', averageRating: 10, numVotes: 5 });
    expect(rows[1]).toEqual({ tconst: 'tt99000002', averageRating: 2.6, numVotes: 3_200_457 });
  });

  test('reads the gzipped fixture', async () => {
    const rows = await collect(chunked(fixture('')));
    expect(rows).toHaveLength(50);
    expect(rows[1]).toEqual({ tconst: 'tt99100001', averageRating: 4.7, numVotes: 3_200_457 });
  });

  test('names the line of a row with a non-numeric vote count', async () => {
    // The header is line 1
    await expect(collect(chunked(fixture('.malformed')))).rejects.toThrow('IMDb ratings line 31: numVotes');
    await expect(read('tconst\taverageRating\tnumVotes\ntt0000001\t5.0\tmany')).rejects.toThrow('line 2');
  });

  test('reads a last row with no newline', async () => {
    await expect(read(sample.trimEnd())).resolves.toHaveLength(199);
  });

  test('rejects a file with other columns', async () => {
    await expect(read('tconst\tvotes\n')).rejects.toThrow('header');
    await expect(read('')).rejects.toThrow('header');
  });

  test('rejects a row with a missing field', async () => {
    await expect(read('tconst\taverageRating\tnumVotes\ntt0000001\t5.0\n')).rejects.toThrow('numVotes');
  });

  test('fails on a truncated download', async () => {
    const bytes = gzipSync(sample);
    await expect(collect(chunked(bytes.subarray(0, bytes.length / 2)))).rejects.toThrow();
  });
});

describe('fetchRatings', () => {
  test('finishes the download before the first row is asked for', async () => {
    let downloaded = false;
    const bytes = new Uint8Array(fixture(''));
    // Several chunks, since a stream pulls its first one before anyone reads it
    const chunks = [bytes.subarray(0, 100), bytes.subarray(100, 200), bytes.subarray(200)];
    const body = new ReadableStream({
      pull(controller) {
        const chunk = chunks.shift();
        if (chunk) return controller.enqueue(chunk);
        controller.close();
        downloaded = true;
      },
    });
    vi.stubGlobal('fetch', async () => new Response(body));
    const source = await fetchRatings();
    vi.unstubAllGlobals();
    expect(downloaded).toBe(true);
    await expect(collect(source)).resolves.toHaveLength(50);
  });

  test('fails on an HTTP error', async () => {
    vi.stubGlobal('fetch', async () => new Response('no', { status: 503 }));
    await expect(fetchRatings()).rejects.toThrow('HTTP 503');
    vi.unstubAllGlobals();
  });
});

import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { readRatings } from './imdb.js';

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

describe('readRatings', () => {
  test('reads every row of the sample', async () => {
    const rows = await read(sample);
    expect(rows).toHaveLength(199);
    const [tconst, averageRating, numVotes] = sample.split('\n')[1]?.split('\t') ?? [];
    expect(rows[0]).toEqual({ tconst, averageRating: Number(averageRating), numVotes: Number(numVotes) });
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

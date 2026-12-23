import { createWriteStream } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { createGunzip } from 'node:zlib';
import { z } from 'zod';

const RATINGS_URL = 'https://datasets.imdbws.com/title.ratings.tsv.gz';
const HEADER = 'tconst\taverageRating\tnumVotes';
const TIMEOUT_MS = 300_000;

export const ratingSchema = z.object({
  tconst: z.string().regex(/^tt\d+$/),
  averageRating: z.coerce.number().min(1).max(10),
  numVotes: z.coerce.number().int().positive(),
});

/**
 * The gzipped ratings dataset, as a stream of a temporary file. The download is finished first, so that its timeout
 * does not count the time a slow reader takes.
 */
export async function fetchRatings(): Promise<Readable> {
  const response = await fetch(RATINGS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok || !response.body) {
    throw new Error(`IMDb ratings dataset returned HTTP ${response.status}`);
  }
  const directory = await mkdtemp(join(tmpdir(), 'stralgo-imdb-'));
  try {
    const path = join(directory, 'title.ratings.tsv.gz');
    await pipeline(Readable.fromWeb(response.body as ReadableStream), createWriteStream(path));
    // The open handle outlives the directory, so nothing is left behind however the read ends
    return (await open(path)).createReadStream();
  } finally {
    await rm(directory, { recursive: true });
  }
}

function parseRow(line: string, number: number): z.infer<typeof ratingSchema> {
  const [tconst, averageRating, numVotes] = line.split('\t');
  const row = ratingSchema.safeParse({ tconst, averageRating, numVotes });
  if (row.success) return row.data;
  const issues = row.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new Error(`IMDb ratings line ${number}: ${issues.join('; ')}`);
}

/** Reads the gzipped dataset row by row, holding one chunk at a time. */
export async function* readRatings(gzipped: Readable): AsyncGenerator<z.infer<typeof ratingSchema>> {
  const tsv = createGunzip();
  // A failure upstream destroys `tsv`, so the loop below throws it
  const done = pipeline(gzipped, tsv);
  done.catch(() => {});
  let rest = '';
  let header: string | undefined;
  // Counted as in the file, where the header is line 1
  let number = 1;
  for await (const chunk of tsv.setEncoding('utf8')) {
    const lines = (rest + String(chunk)).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (header === undefined) {
        header = line;
        if (header !== HEADER) throw new Error('Unrecognised IMDb ratings header');
      } else {
        yield parseRow(line, ++number);
      }
    }
  }
  if (header === undefined) throw new Error('Unrecognised IMDb ratings header');
  if (rest) yield parseRow(rest, number + 1);
  await done;
}

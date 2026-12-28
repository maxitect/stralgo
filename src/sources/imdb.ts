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
const BASICS_URL = 'https://datasets.imdbws.com/title.basics.tsv.gz';
const BASICS_HEADER =
  'tconst\ttitleType\tprimaryTitle\toriginalTitle\tisAdult\tstartYear\tendYear\truntimeMinutes\tgenres';
// Some thirty times the size of the ratings
const BASICS_TIMEOUT_MS = 1_800_000;

export const ratingSchema = z.object({
  tconst: z.string().regex(/^tt\d+$/),
  averageRating: z.coerce.number().min(1).max(10),
  numVotes: z.coerce.number().int().positive(),
});

// `\N` is IMDb's empty
const year = z
  .string()
  .regex(/^(\\N|\d{4})$/)
  .transform((value) => (value === '\\N' ? null : Number(value)));

const basicsSchema = z.object({
  tconst: ratingSchema.shape.tconst,
  titleType: z.string(),
  startYear: year,
  endYear: year,
  genres: z
    .string()
    .regex(/^(\\N|[A-Za-z-]+(,[A-Za-z-]+)*)$/)
    .transform((list) => (list === '\\N' ? [] : list.split(','))),
});

/**
 * A gzipped IMDb dataset, as a stream of a temporary file. The download is finished first, so that its timeout
 * does not count the time a slow reader takes.
 */
async function fetchDataset(url: string, label: string, timeout: number): Promise<Readable> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!response.ok || !response.body) {
    throw new Error(`IMDb ${label} dataset returned HTTP ${response.status}`);
  }
  const directory = await mkdtemp(join(tmpdir(), 'stralgo-imdb-'));
  try {
    const path = join(directory, 'dataset.tsv.gz');
    await pipeline(Readable.fromWeb(response.body as ReadableStream), createWriteStream(path));
    // The open handle outlives the directory, so nothing is left behind however the read ends
    return (await open(path)).createReadStream();
  } finally {
    await rm(directory, { recursive: true });
  }
}

export const fetchRatings = () => fetchDataset(RATINGS_URL, 'ratings', TIMEOUT_MS);

export const fetchBasics = () => fetchDataset(BASICS_URL, 'basics', BASICS_TIMEOUT_MS);

function parseRow<T>(schema: z.ZodType<T>, row: unknown, label: string, number: number): T {
  const parsed = schema.safeParse(row);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new Error(`IMDb ${label} line ${number}: ${issues.join('; ')}`);
}

/** Reads a gzipped dataset line by line after its header, holding one chunk at a time. */
async function* readLines(gzipped: Readable, expected: string, label: string) {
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
        if (header !== expected) throw new Error(`Unrecognised IMDb ${label} header`);
      } else {
        yield { line, number: ++number };
      }
    }
  }
  if (header === undefined) throw new Error(`Unrecognised IMDb ${label} header`);
  if (rest) yield { line: rest, number: number + 1 };
  await done;
}

export async function* readRatings(gzipped: Readable): AsyncGenerator<z.infer<typeof ratingSchema>> {
  for await (const { line, number } of readLines(gzipped, HEADER, 'ratings')) {
    const [tconst, averageRating, numVotes] = line.split('\t');
    yield parseRow(ratingSchema, { tconst, averageRating, numVotes }, 'ratings', number);
  }
}

/** A series' first and last year. A mini-series with no end named began and ended in one. */
function yearsOf({ titleType, startYear, endYear }: z.output<typeof basicsSchema>) {
  if ((titleType !== 'tvSeries' && titleType !== 'tvMiniSeries') || startYear === null) return undefined;
  const end = titleType === 'tvMiniSeries' ? (endYear ?? startYear) : endYear;
  return end !== null && end < startYear ? undefined : { startYear, endYear: end };
}

/**
 * The genres and a series' years of the titles in `wanted`. The dataset holds millions of others, which are passed
 * over unparsed.
 */
export async function* readBasics(gzipped: Readable, wanted: ReadonlySet<string>) {
  for await (const { line, number } of readLines(gzipped, BASICS_HEADER, 'basics')) {
    const tconst = line.slice(0, line.indexOf('\t'));
    if (!wanted.has(tconst)) continue;
    const [, titleType, , , , startYear, endYear, , genres] = line.split('\t');
    const row = parseRow(basicsSchema, { tconst, titleType, startYear, endYear, genres }, 'basics', number);
    yield { tconst, genres: row.genres, years: yearsOf(row) };
  }
}

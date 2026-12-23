// Spike S4 (PLAN M0), throwaway. Real titles go to .private/ only; the output is counts and scores.
//   --favourites            save the favourites read from stdin, for the pool and the sheet
//   --pool                  assemble the title pool from the library and TMDB recommendations
//   --embed <model|all>     embed the pool; a hosted model is called only with --paid
//   --sheet                 write the blind neighbour sheet for the favourites
//   --report                median rank and recall@100 per model
import { execFileSync } from 'node:child_process';
import { createHash, randomInt } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { inflateSync } from 'node:zlib';
import { z } from 'zod';
import { buildDocument, type DocumentTitle } from '../src/engine/document.js';
import { libraryItemSchema } from '../src/sources/stremio.js';
import {
  fetchMovie,
  fetchSeries,
  findByImdbId,
  findSchema,
  moviePageSchema,
  movieSchema,
  searchMovies,
  searchSeries,
  seriesPageSchema,
  seriesSchema,
} from '../src/sources/tmdb.js';

const POOL_SIZE = 2000;
const TOP_CAST = 5; // SPEC §4.1
const CONCURRENCY = 8;
const NEAREST = 5; // SPEC §6.2
const RECALL_AT = 100;
const NEIGHBOURS = 10;
const FULL_CATALOGUE = 50_000;
// Small enough for a free tier limited to 10,000 tokens a minute
const BATCH_TOKENS = 3000;
const BATCH_DOCUMENTS = 100;
const LOCAL_BATCH_DOCUMENTS = 4;
const HOSTED_ATTEMPTS = 40;

const { values: args } = parseArgs({
  options: {
    favourites: { type: 'boolean' },
    pool: { type: 'boolean' },
    embed: { type: 'string' },
    paid: { type: 'boolean' },
    sheet: { type: 'boolean' },
    report: { type: 'boolean' },
  },
});

// The main checkout holds .env and .private/, also when this runs in a worktree
const root =
  process.env.SPIKE_ROOT ??
  dirname(
    execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim(),
  );
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const privateDir = join(root, '.private');
const tmdbDir = join(privateDir, 'tmdb');
const outDir = join(privateDir, 'embeddings');
const poolFile = join(outDir, 'pool.json');
const favouritesFile = join(outDir, 'favourites.txt');

const write = (file: string, content: string) => {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, content, { mode: 0o600 });
};
const append = (file: string, content: string) => {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  appendFileSync(file, content, { mode: 0o600 });
};
const readJson = <T extends z.ZodType>(schema: T, file: string): z.output<T> =>
  schema.parse(JSON.parse(readFileSync(file, 'utf8')));

function secret(name: 'TMDB_API_KEY' | 'VOYAGE_API_KEY' | 'GEMINI_API_KEY'): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Add it to ${join(root, '.env')}`);
  // fetch quotes a malformed header value in its error, and here that is the key
  if (!/^[\x21-\x7e]+$/.test(value)) throw new Error(`${name} contains a space, a line break or a non-ASCII character`);
  return value;
}

// ---------------------------------------------------------------- the pool

const titleType = z.enum(['movie', 'series']);
type TitleType = z.infer<typeof titleType>;

const poolSchema = z.array(
  z.object({
    key: z.string(),
    imdbId: z.string().nullable(),
    type: titleType,
    name: z.string(),
    year: z.number().nullable(),
    library: z.boolean(),
    positive: z.boolean(),
    document: z.string(),
  }),
);
type Entry = z.infer<typeof poolSchema>[number];
type Ref = { type: TitleType; id: number };

const readPool = () => readJson(poolSchema, poolFile);
const keyOf = ({ type, id }: Ref) => `${type}:${id}`;
const tmdbName = ({ type }: Ref) => (type === 'movie' ? 'movie' : 'tv');
const tmdbRequest = () => ({ apiKey: secret('TMDB_API_KEY'), language: 'en-GB' });

async function inParallel<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) results[i] = await run(items[i]!);
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

async function cached<T extends z.ZodType>(
  schema: T,
  name: string,
  fetchIt: (onPayload: (payload: unknown) => void) => Promise<unknown>,
): Promise<z.output<T>> {
  const file = join(tmdbDir, `${name}.json`);
  if (!existsSync(file)) await fetchIt((payload) => write(file, JSON.stringify(payload)));
  return readJson(schema, file);
}

async function details(ref: Ref): Promise<{ imdbId: string | null; title: DocumentTitle }> {
  const file = `${tmdbName(ref)}-${ref.id}`;
  const year = (date: string | null) => (date ? Number(date.slice(0, 4)) : null);
  const names = (values: { name: string }[]) => values.map((value) => value.name);
  const top = (cast: { name: string; order: number }[]) =>
    names(cast.toSorted((a, b) => a.order - b.order).slice(0, TOP_CAST));
  if (ref.type === 'movie') {
    const movie = await cached(movieSchema, file, (onPayload) => fetchMovie(ref.id, { ...tmdbRequest(), onPayload }));
    return {
      imdbId: movie.external_ids.imdb_id || null,
      title: {
        type: 'movie',
        name: movie.title,
        year: year(movie.release_date),
        genres: names(movie.genres),
        keywords: names(movie.keywords.keywords),
        tagline: movie.tagline,
        overview: movie.overview,
        cast: top(movie.credits.cast),
        directors: names(movie.credits.crew.filter((person) => person.job === 'Director')),
        creators: [],
        countries: movie.origin_country,
        networks: [],
      },
    };
  }
  const series = await cached(seriesSchema, file, (onPayload) => fetchSeries(ref.id, { ...tmdbRequest(), onPayload }));
  return {
    imdbId: series.external_ids.imdb_id || null,
    title: {
      type: 'series',
      name: series.name,
      year: year(series.first_air_date),
      genres: names(series.genres),
      keywords: names(series.keywords.results),
      tagline: series.tagline,
      overview: series.overview,
      cast: top(series.aggregate_credits.cast),
      directors: [],
      creators: names(series.created_by),
      countries: series.origin_country,
      networks: names(series.networks),
    },
  };
}

async function entry(ref: Ref, flags: { library: boolean; positive: boolean }): Promise<Entry> {
  const { imdbId, title } = await details(ref);
  return {
    key: keyOf(ref),
    imdbId,
    type: title.type,
    name: title.name,
    year: title.year,
    ...flags,
    document: buildDocument(title),
  };
}

// The rough positive rule, until T019: flagged watched, or a series past its third episode
function positive({ type, state }: z.infer<typeof libraryItemSchema>): boolean {
  if (state.flaggedWatched > 0) return true;
  const bitfield = type === 'series' && state.watched?.split(':').at(-1);
  if (!bitfield) return false;
  let episodes = 0;
  for (let byte of inflateSync(Buffer.from(bitfield, 'base64'))) for (; byte; byte >>= 1) episodes += byte & 1;
  return episodes > 3;
}

async function resolve(imdbId: string, type: string): Promise<Ref | undefined> {
  const found = await cached(findSchema, `find-${imdbId}`, (onPayload) =>
    findByImdbId(imdbId, { ...tmdbRequest(), onPayload }),
  );
  const movie = found.movie_results[0] && { type: 'movie' as const, id: found.movie_results[0].id };
  const series = found.tv_results[0] && { type: 'series' as const, id: found.tv_results[0].id };
  // SPEC §4.1: Stremio and TMDB can disagree on the type
  return type === 'movie' ? (movie ?? series) : (series ?? movie);
}

async function related(ref: Ref, page: number): Promise<Ref[]> {
  const schema = ref.type === 'movie' ? moviePageSchema : seriesPageSchema;
  const suffix = page === 1 ? '' : `-p${page}`;
  const body = await cached(schema, `${tmdbName(ref)}-${ref.id}-recommendations${suffix}`, async (onPayload) => {
    // The client has no page parameter
    const query = new URLSearchParams({ language: 'en-GB', page: String(page), api_key: secret('TMDB_API_KEY') });
    const url = `https://api.themoviedb.org/3/${tmdbName(ref)}/${ref.id}/recommendations?${query}`;
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (response.status === 429 && attempt < 5) {
        await sleep(1000 * attempt);
        continue;
      }
      if (!response.ok) throw new Error(`TMDB recommendations returned HTTP ${response.status}`);
      return onPayload(await response.json());
    }
  });
  return body.results.map(({ id }) => ({ type: ref.type, id }));
}

// ---------------------------------------------------------------- favourites

const fold = (name: string) => name.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();

/**
 * One favourite a line: `Title (year) series ; viewer ; sheet`. `film` or `series`; `pool` instead of `sheet`
 * keeps it off the sheet; `#<TMDB id>` after the type settles a name that TMDB holds twice.
 */
function readFavourites() {
  return readFileSync(favouritesFile, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line, i) => {
      const match = /^(.*?)\s*\((\d{4})\)\s*(film|series)(?:\s+#(\d+))?\s*;\s*([\w-]+)\s*;\s*(sheet|pool)$/.exec(line);
      if (!match) throw new Error(`Favourite ${i + 1} is not "Title (year) film|series ; viewer ; sheet|pool"`);
      const [, name, year, kind, id, , use] = match;
      const type: TitleType = kind === 'film' ? 'movie' : 'series';
      return { line: i + 1, name: name!, year: Number(year), type, id: id ? Number(id) : null, onSheet: use === 'sheet' };
    });
}
type Favourite = ReturnType<typeof readFavourites>[number];

/** The TMDB title with exactly this name, year and type. */
async function search({ line, name, year, type, id }: Favourite): Promise<Ref> {
  const found =
    type === 'movie'
      ? (await searchMovies(name, tmdbRequest())).results.map((r) => ({ id: r.id, name: r.title, date: r.release_date }))
      : (await searchSeries(name, tmdbRequest())).results.map((r) => ({ id: r.id, name: r.name, date: r.first_air_date }));
  const hits = found.filter((r) => fold(r.name) === fold(name) && r.date?.startsWith(String(year)) && (!id || r.id === id));
  if (hits.length !== 1) throw new Error(`Favourite ${line} matches ${hits.length} TMDB titles. Check its name, year and type`);
  return { type, id: hits[0]!.id };
}

function inPool(pool: Entry[], { line, name, year, type }: Favourite): Entry {
  const matches = pool.filter((t) => fold(t.name) === fold(name) && t.year === year && t.type === type);
  const own = matches.filter((t) => t.library);
  const best = own.length ? own : matches;
  if (best.length !== 1) throw new Error(`Favourite ${line} matches ${best.length} titles in the pool`);
  return best[0]!;
}

async function assemblePool() {
  const captures = join(privateDir, 'stremio');
  const latest = readdirSync(captures)
    .filter((file) => /^library-[\d-]+\.json$/.test(file))
    .sort()
    .at(-1);
  if (!latest) throw new Error(`No library capture in ${captures}`);
  const items = readJson(z.array(libraryItemSchema), join(captures, latest)).filter((item) => /^tt\d+$/.test(item._id));

  const library = new Map<string, { ref: Ref; positive: boolean }>();
  let unresolved = 0;
  const resolved = await inParallel(items, async (item) => ({ item, ref: await resolve(item._id, item.type) }));
  for (const { item, ref } of resolved) {
    if (ref) library.set(keyOf(ref), { ref, positive: positive(item) });
    else unresolved++;
  }

  // Every favourite comes with its recommendations. One outside the library is not a positive watch
  const forced = new Map<string, Ref>();
  let outside = 0;
  for (const favourite of readFavourites()) {
    const ref = await search(favourite);
    if (!library.has(keyOf(ref))) outside++;
    for (const other of [ref, ...(await related(ref, 1))]) {
      if (!library.has(keyOf(other))) forced.set(keyOf(other), other);
    }
  }

  const watched = [...library.values()].filter((title) => title.positive);
  const found = new Map<string, { ref: Ref; times: number }>();
  const wanted = POOL_SIZE - library.size - forced.size;
  let page = 0;
  while (found.size < wanted && page < 10) {
    page++;
    for (const refs of await inParallel(watched, ({ ref }) => related(ref, page))) {
      for (const ref of refs) {
        const key = keyOf(ref);
        if (library.has(key) || forced.has(key)) continue;
        const seen = found.get(key);
        if (seen) seen.times++;
        else found.set(key, { ref, times: 1 });
      }
    }
  }
  // The most often recommended first, then the key, so that a rerun picks the same titles
  const candidates = [...found]
    .sort(([a, x], [b, y]) => y.times - x.times || a.localeCompare(b))
    .slice(0, wanted)
    .map(([, value]) => value.ref);

  const pool = [
    ...(await inParallel([...library.values()], (t) => entry(t.ref, { library: true, positive: t.positive }))),
    ...(await inParallel([...forced.values(), ...candidates], (ref) => entry(ref, { library: false, positive: false }))),
  ];
  write(poolFile, JSON.stringify(pool));

  const count = (test: (title: Entry) => boolean) => pool.filter(test).length;
  console.log(`library items with a tt id: ${items.length}, unresolved: ${unresolved}`);
  console.log(
    `positive: ${count((t) => t.positive)} (${count((t) => t.positive && t.type === 'movie')} films, ${count((t) => t.positive && t.type === 'series')} series)`,
  );
  console.log(`favourites outside the library: ${outside}, titles they brought: ${forced.size}`);
  console.log(`recommendation pages read per watched title: ${page}, distinct candidates: ${found.size}`);
  console.log(
    `pool: ${pool.length} (${count((t) => t.type === 'movie')} films, ${count((t) => t.type === 'series')} series, ${count((t) => t.library)} from the library)`,
  );
  console.log(`mean document length: ${Math.round(pool.reduce((sum, t) => sum + t.document.length, 0) / pool.length)} characters`);
}

// ---------------------------------------------------------------- the models

type Embedded = { vectors: number[][]; tokens: number };
type Model = {
  alias: string;
  id: string;
  dimension: number;
  hosted: boolean;
  /** US dollars per million input tokens. */
  price: number;
  prefix: string;
  load: () => Promise<(texts: string[]) => Promise<Embedded>>;
};

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    if (response.ok) return response.json();
    let message = await response.text();
    // A daily cap does not clear by waiting a few seconds
    const retry = (response.status === 429 && !message.includes('PerDay')) || response.status >= 500;
    if (retry && attempt < HOSTED_ATTEMPTS) {
      await sleep(1000 * (Number(response.headers.get('retry-after')) || 25));
      continue;
    }
    // A provider may quote the key back
    for (const value of Object.values(headers)) message = message.replaceAll(value.replace('Bearer ', ''), '<key>');
    throw new Error(`${new URL(url).host} returned HTTP ${response.status}: ${message.slice(0, 900)}`);
  }
}

const voyageResponse = z.object({
  data: z.array(z.object({ index: z.number().int(), embedding: z.array(z.number()) })),
  usage: z.object({ total_tokens: z.number().int() }),
});
const geminiResponse = z.object({
  embeddings: z.array(z.object({ values: z.array(z.number()) })),
  usageMetadata: z.object({ promptTokenCount: z.number().int() }).optional(),
});

const models: Model[] = [
  {
    alias: 'voyage',
    id: 'voyage-4',
    dimension: 1024,
    hosted: true,
    price: 0.06,
    prefix: '',
    load: async () => {
      const authorization = `Bearer ${secret('VOYAGE_API_KEY')}`;
      return async (input) => {
        const body = { model: 'voyage-4', input, input_type: 'document', output_dimension: 1024, truncation: false };
        const { data, usage } = voyageResponse.parse(
          await post('https://api.voyageai.com/v1/embeddings', { authorization }, body),
        );
        return { vectors: data.toSorted((a, b) => a.index - b.index).map((d) => d.embedding), tokens: usage.total_tokens };
      };
    },
  },
  {
    alias: 'gemini',
    id: 'gemini-embedding-2',
    dimension: 768,
    hosted: true,
    price: 0.2,
    prefix: 'title: none | text: ',
    load: async () => {
      const key = secret('GEMINI_API_KEY');
      return async (texts) => {
        const requests = texts.map((text) => ({
          model: 'models/gemini-embedding-2',
          content: { parts: [{ text }] },
          embedContentConfig: { outputDimensionality: 768, autoTruncate: false },
        }));
        const { embeddings, usageMetadata } = geminiResponse.parse(
          await post(
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents',
            { 'x-goog-api-key': key },
            { requests },
          ),
        );
        const tokens = usageMetadata?.promptTokenCount ?? texts.reduce((sum, text) => sum + estimateTokens(text), 0);
        return { vectors: embeddings.map((e) => e.values), tokens };
      };
    },
  },
  {
    alias: 'gemma',
    id: 'embeddinggemma-2',
    dimension: 768,
    hosted: false,
    price: 0,
    prefix: 'title: none | text: ',
    load: async () => {
      const { AutoConfig, AutoModel, AutoTokenizer, env } = await import('@huggingface/transformers');
      env.cacheDir = join(outDir, 'hf-cache');
      const repo = 'onnx-community/embeddinggemma-2-ONNX';
      // Text only: without these the vision and audio encoders are loaded too
      const config = await AutoConfig.from_pretrained(repo);
      Object.assign(config, { vision_config: null, audio_config: null });
      // Fixed threads and no memory arena: the job must fit the limits of SPEC §10.6
      const session_options = { intraOpNumThreads: 4, enableCpuMemArena: false, enableMemPattern: false };
      const model = await AutoModel.from_pretrained(repo, { config, dtype: 'q8', session_options });
      const tokenizer = await AutoTokenizer.from_pretrained(repo);
      return async (texts) => {
        const inputs = tokenizer(texts, { padding: true, truncation: true });
        const { sentence_embedding } = await model(inputs);
        const mask = inputs.attention_mask.tolist() as bigint[][];
        const tokens = mask.flat().reduce((sum, bit) => sum + Number(bit), 0);
        return { vectors: sentence_embedding.tolist(), tokens };
      };
    },
  },
];

const modelDir = (model: Model) => join(outDir, model.id);
const hashOf = (model: Model, text: string) =>
  createHash('sha256').update(`${model.id}\n${model.dimension}\n${text}`).digest('hex');
const vectorLine = z.object({ hash: z.string(), vector: z.array(z.number()) });
const runLine = z.object({
  documents: z.number(),
  tokens: z.number(),
  seconds: z.number(),
  peakRssMiB: z.number(),
  cgroupPeakMiB: z.number().nullable(),
  memoryLimitMiB: z.number().nullable(),
});

const readLines = <T extends z.ZodType>(schema: T, file: string): z.output<T>[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => schema.parse(JSON.parse(line)))
    : [];

const vectorCache = (model: Model) =>
  new Map(readLines(vectorLine, join(modelDir(model), 'vectors.jsonl')).map((line) => [line.hash, line.vector]));

// A rough figure for before the call; the run records what the model itself counted
const estimateTokens = (text: string) => Math.ceil(text.length / 4);
const dollars = (tokens: number, price: number) => `$${((tokens * price) / 1e6).toFixed(4)}`;

function cgroupMiB(name: 'memory.peak' | 'memory.max'): number | null {
  const file = `/sys/fs/cgroup/${name}`;
  const value = existsSync(file) ? Number(readFileSync(file, 'utf8')) : NaN;
  return Number.isFinite(value) ? Math.round(value / 2 ** 20) : null;
}

function batches(texts: string[], size: number): string[][] {
  const result: string[][] = [];
  let tokens = Infinity;
  for (const text of texts) {
    const cost = estimateTokens(text);
    if (tokens + cost > BATCH_TOKENS || result.at(-1)!.length >= size) {
      result.push([]);
      tokens = 0;
    }
    result.at(-1)!.push(text);
    tokens += cost;
  }
  return result;
}

async function embed(model: Model) {
  const cache = vectorCache(model);
  const texts = readPool().map((title) => model.prefix + title.document);
  const pending = [...new Set(texts.filter((text) => !cache.has(hashOf(model, text))))];
  const estimate = pending.reduce((sum, text) => sum + estimateTokens(text), 0);
  const full = Math.round((texts.reduce((sum, text) => sum + estimateTokens(text), 0) / texts.length) * FULL_CATALOGUE);
  console.log(`${model.id}: ${texts.length} documents, ${texts.length - pending.length} cached, ${pending.length} to embed`);
  console.log(`  estimated tokens to embed: ${estimate}, cost: ${dollars(estimate, model.price)}`);
  console.log(`  estimated for ${FULL_CATALOGUE} documents: ${full} tokens, ${dollars(full, model.price)}`);
  if (!pending.length) return;
  if (model.hosted && !args.paid) {
    console.error(`  refused: ${model.id} is a hosted API. Pass --paid to call it`);
    process.exitCode = 1;
    return;
  }

  const run = await model.load();
  const started = performance.now();
  let done = 0;
  let tokens = 0;
  // Documents of like length share a local batch, so that padding costs little
  const ordered = model.hosted ? pending : pending.toSorted((a, b) => a.length - b.length);
  for (const batch of batches(ordered, model.hosted ? BATCH_DOCUMENTS : LOCAL_BATCH_DOCUMENTS)) {
    const result = await run(batch);
    if (result.vectors.length !== batch.length || result.vectors.some((v) => v.length !== model.dimension)) {
      throw new Error(`${model.id} returned vectors of an unexpected shape`);
    }
    const lines = batch.map((text, i) => {
      const vector = result.vectors[i]!;
      const length = Math.hypot(...vector);
      return JSON.stringify({ hash: hashOf(model, text), vector: vector.map((x) => x / length) });
    });
    append(join(modelDir(model), 'vectors.jsonl'), `${lines.join('\n')}\n`);
    done += batch.length;
    tokens += result.tokens;
    if (done % 500 < batch.length) console.log(`  ${done} of ${pending.length}`);
  }
  const stats: z.infer<typeof runLine> = {
    documents: done,
    tokens,
    seconds: Number(((performance.now() - started) / 1000).toFixed(1)),
    peakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024),
    cgroupPeakMiB: cgroupMiB('memory.peak'),
    memoryLimitMiB: cgroupMiB('memory.max'),
  };
  append(join(modelDir(model), 'runs.jsonl'), `${JSON.stringify(stats)}\n`);
  console.log('  run:', JSON.stringify(stats), `cost: ${dollars(tokens, model.price)}`);
}

// ---------------------------------------------------------------- the evaluations

const dot = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i]!, 0);

function vectorsFor(model: Model, pool: Entry[]): (number[] | undefined)[] {
  const cache = vectorCache(model);
  return pool.map((title) => cache.get(hashOf(model, model.prefix + title.document)));
}

function complete(model: Model, pool: Entry[]): number[][] {
  const vectors = vectorsFor(model, pool);
  const missing = vectors.filter((v) => !v).length;
  if (missing) throw new Error(`${model.id}: ${missing} of ${pool.length} documents have no vector. Run --embed ${model.alias}`);
  return vectors as number[][];
}

/** Leave one out over the positive titles: the hidden title's rank among everything not used to find it. */
function ranks(pool: Entry[], vectors: number[][]): number[] {
  const watched = pool.flatMap((title, i) => (title.positive ? [i] : []));
  const similarity = vectors.map((vector) => watched.map((w) => dot(vector, vectors[w]!)));
  return watched.map((hidden, h) => {
    const score = (i: number) => {
      const nearest = similarity[i]!.filter((_, w) => w !== h)
        .sort((a, b) => b - a)
        .slice(0, NEAREST);
      return nearest.reduce((sum, x) => sum + x, 0) / nearest.length;
    };
    const target = score(hidden);
    return 1 + pool.filter((title, i) => !title.positive && score(i) > target).length;
  });
}

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  return (sorted[Math.floor(middle)]! + sorted[Math.ceil(middle) - 1]!) / 2;
}

function report() {
  const pool = readPool();
  console.log(`positive titles: ${pool.filter((title) => title.positive).length}`);
  console.log(
    `model | titles | dimension | median rank | recall@${RECALL_AT} | seconds | tokens | cost per ${FULL_CATALOGUE} | peak RSS MiB`,
  );
  for (const model of models) {
    const titles = vectorsFor(model, pool).filter(Boolean).length;
    if (titles < pool.length) {
      console.log(`${model.id} | ${titles} of ${pool.length} | ${model.dimension} | not evaluated: run --embed ${model.alias}`);
      process.exitCode = 1;
      continue;
    }
    const found = ranks(pool, complete(model, pool));
    const runs = readLines(runLine, join(modelDir(model), 'runs.jsonl'));
    const sum = (field: 'documents' | 'tokens' | 'seconds') => runs.reduce((total, run) => total + run[field], 0);
    console.log(
      [
        model.id,
        titles,
        model.dimension,
        median(found),
        (found.filter((rank) => rank <= RECALL_AT).length / found.length).toFixed(3),
        sum('seconds').toFixed(1),
        sum('tokens'),
        dollars((sum('tokens') / sum('documents')) * FULL_CATALOGUE, model.price),
        Math.max(...runs.map((run) => run.peakRssMiB)),
      ].join(' | '),
    );
  }
}

function writeSheet() {
  const pool = readPool();
  const vectors = models.map((model) => complete(model, pool));
  const keyFile = join(outDir, 'sheet-key.json');
  const letters = ['A', 'B', 'C'] as const;
  const shuffled = () => {
    const order = models.map((model) => model.id);
    for (let i = order.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    return Object.fromEntries(letters.map((letter, i) => [letter, order[i]!]));
  };
  // Kept across reruns, so that a ranking already given still means the same
  const key = existsSync(keyFile) ? readJson(z.record(z.enum(letters), z.string()), keyFile) : shuffled();
  write(keyFile, JSON.stringify(key, null, 2));

  const label = (title: Entry) =>
    `${title.name.replaceAll('|', '/')} (${title.year ?? '?'}) ${title.type === 'movie' ? 'film' : 'series'}`;
  const sections = readFavourites()
    .filter((favourite) => favourite.onSheet)
    .map((favourite, n) => {
      const title = inPool(pool, favourite);
      const at = pool.indexOf(title);
      const lists = letters.map((letter) => {
        const own = vectors[models.findIndex((model) => model.id === key[letter])]!;
        return pool
          .map((other, i) => ({ other, score: i === at ? -Infinity : dot(own[at]!, own[i]!) }))
          .sort((a, b) => b.score - a.score)
          .slice(0, NEIGHBOURS);
      });
      const rows = Array.from(
        { length: NEIGHBOURS },
        (_, i) => `| ${i + 1} | ${lists.map((list) => label(list[i]!.other)).join(' | ')} |`,
      );
      return [`## ${n + 1}. ${label(title)}`, '', '| # | A | B | C |', '|---|---|---|---|', ...rows].join('\n');
    });
  const sheet = join(outDir, 'neighbour-sheet.md');
  const intro = [
    '# Which list suits you best?',
    '',
    'For each favourite, three lists of the titles judged closest to it. A, B and C are the same three',
    'throughout. Read what you like, then rank them overall, best first, for example `B > A > C`.',
    '',
    'Overall ranking:',
    '',
    'Anything you noticed (optional):',
  ].join('\n');
  write(sheet, `${intro}\n\n${sections.join('\n\n')}\n`);
  console.log(`wrote ${sections.length} favourites to ${sheet}`);
}

if (args.favourites) {
  write(favouritesFile, readFileSync(0, 'utf8'));
  console.log(`favourites saved: ${readFavourites().length}`);
} else if (args.pool) await assemblePool();
else if (args.embed) {
  const chosen = models.filter((model) => args.embed === 'all' || model.alias === args.embed);
  if (!chosen.length) throw new Error(`Unknown model. One of: all, ${models.map((m) => m.alias).join(', ')}`);
  for (const model of chosen) await embed(model);
} else if (args.sheet) writeSheet();
else if (args.report) report();
else console.log('Pass --favourites, --pool, --embed <model|all> [--paid], --sheet or --report');

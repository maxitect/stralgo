// Retest of the embeddings (T071, SPEC §9.2). Reads DATABASE_URL, writes vectors to .private/, prints no title.
//   --plan                      the pool, and the estimate of each run
//   --embed <candidate|all>     embed what is not cached yet; a hosted model is called only with --paid
//   --stand-in                  with --embed, a made-up client that bills five times the estimate, to prove the stop
//   --report                    every figure on the open answers
//   --report --reserve          the one reading of the reserved answers
//   --report … --allow-missing  leave out a candidate that is not fully embedded, and say so
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { cell, type Figure } from '../src/backtest/compare.js';
import {
  type FullData,
  hiddenRanks,
  orderFigures,
  orderRanks,
  recallFigures,
  type Variant,
  type Viewer,
} from '../src/backtest/full.js';
import { loadFullData } from '../src/backtest/load.js';
import { type Phase, phaseData, withVectors } from '../src/backtest/splits.js';
import { loadConfig } from '../src/config.js';
import { closeDb, FIRST_HOUSEHOLD, getDb, householdDb } from '../src/db/index.js';
import { currentModel, titleEmbeddings } from '../src/db/schema/index.js';
import { ensureViewers } from '../src/db/viewers.js';
import { readDocuments } from '../src/jobs/embed.js';
import { embedDocuments } from '../src/sources/embeddings.js';

// What these measure is the first household's
const db = householdDb(FIRST_HOUSEHOLD);

const POOL_SIZE = 6000;
const CATALOGUE = 28_010;
const STOP_AT = 2; // times the estimate
const CHARS_PER_TOKEN = 3.5;
// Voyage allows an account with no payment method 3 requests and 10,000 tokens a minute
const SLOW_BATCH_TOKENS = 3600;
const SLOW_INTERVAL_MS = 20_500;
// A dropped network is asked again, further apart, for this long
const MAX_WAIT_MS = 300_000;
const GIVE_UP_MS = 4 * 3_600_000;
const GEMINI_PREFIX = 'title: none | text: ';

const { values: args } = parseArgs({
  options: {
    plan: { type: 'boolean' },
    embed: { type: 'string' },
    paid: { type: 'boolean' },
    'stand-in': { type: 'boolean' },
    report: { type: 'boolean' },
    reserve: { type: 'boolean' },
    'allow-missing': { type: 'boolean' },
  },
});

// The main checkout holds .private/, also when this runs in a worktree
const root = dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir']).toString().trim());
const outDir = args['stand-in']
  ? mkdtempSync(join(tmpdir(), 't071-stand-in-'))
  : join(root, '.private', 'embeddings', 't071');

// ---------------------------------------------------------------- documents and candidates

const without = (labels: RegExp) => (document: string) =>
  document
    .split('\n')
    .filter((line, index) => index === 0 || !labels.test(line))
    .join('\n');

const documents = {
  present: (document: string) => document,
  'no-credits': without(/^(Cast|Directed by|Created by): /),
  'no-keywords': without(/^Keywords: /),
  // The name line where a title has neither tagline nor overview
  plot: (document: string) => {
    const lines = document.split('\n');
    return lines.find((line, index) => index > 0 && line.startsWith('Overview: '))?.slice('Overview: '.length) ?? lines[0]!;
  },
};

type Client = 'gemini' | 'voyage' | 'local';
type Candidate = {
  name: string;
  model: string;
  dimension: number;
  client: Client;
  /** US dollars per million input tokens, list price. */
  price: number;
  document: keyof typeof documents;
};

const present = { model: currentModel.id, dimension: currentModel.dimension, client: 'gemini', price: 0.2 } as const;
const candidates: Candidate[] = [
  { name: 'present', ...present, document: 'present' },
  { name: 'no-credits', ...present, document: 'no-credits' },
  { name: 'no-keywords', ...present, document: 'no-keywords' },
  { name: 'plot', ...present, document: 'plot' },
  { name: 'voyage-4', model: 'voyage-4', dimension: 1024, client: 'voyage', price: 0.06, document: 'present' },
  { name: 'voyage-4-large', model: 'voyage-4-large', dimension: 1024, client: 'voyage', price: 0.12, document: 'present' },
  { name: 'embeddinggemma-2', model: 'embeddinggemma-2', dimension: 768, client: 'local', price: 0, document: 'present' },
];

const hashOf = (text: string) => createHash('sha256').update(text).digest('hex');
const dirOf = ({ model, document }: Candidate) => join(outDir, `${model}__${document}`);

const vectorLine = z.object({ hash: z.string(), vector: z.array(z.number()) });
const readLines = <T extends z.ZodType>(schema: T, file: string): z.output<T>[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => schema.parse(JSON.parse(line)))
    : [];

function append(file: string, lines: unknown[]) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  appendFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''), { mode: 0o600 });
}

const cacheOf = (candidate: Candidate) =>
  new Map(readLines(vectorLine, join(dirOf(candidate), 'vectors.jsonl')).map((line) => [line.hash, line.vector]));

// ---------------------------------------------------------------- the pool

async function loadPool() {
  await ensureViewers(db, loadConfig());
  const data = await loadFullData(db);
  const named = data.inputs.titles.map((title) => title.titleId).filter((titleId) => data.vectors.has(titleId));
  const taken = new Set(named);
  const others = [...data.vectors.keys()]
    .filter((titleId) => data.ratings.has(titleId) && !taken.has(titleId))
    .sort((a, b) => hashOf(`t071:${a}`).localeCompare(hashOf(`t071:${b}`)));
  // In hash order, so that the order of the requests says nothing of the library
  const ids = [...named, ...others.slice(0, Math.max(0, POOL_SIZE - named.length))].sort((a, b) =>
    hashOf(a).localeCompare(hashOf(b)),
  );
  const texts = new Map<string, string>();
  for (let start = 0; start < ids.length; start += 1000) {
    for (const { titleId, document } of await readDocuments(ids.slice(start, start + 1000))) texts.set(titleId, document);
  }
  return { data, ids, named: named.length, texts };
}
type Pool = Awaited<ReturnType<typeof loadPool>>;

const textsOf = (pool: Pool, candidate: Candidate) =>
  new Map(pool.ids.map((titleId) => [titleId, documents[candidate.document](pool.texts.get(titleId)!)]));

/** The stored vectors of the present model, where they were made from the present document. */
async function exportStored(pool: Pool, candidate: Candidate) {
  const rows = await getDb()
    .select({ titleId: titleEmbeddings.titleId, documentHash: titleEmbeddings.documentHash })
    .from(titleEmbeddings)
    .where(eq(titleEmbeddings.modelId, currentModel.id));
  const stored = new Map(rows.map((row) => [row.titleId, row.documentHash]));
  const cache = cacheOf(candidate);
  const fresh = pool.ids.flatMap((titleId) => {
    const hash = hashOf(pool.texts.get(titleId)!);
    return stored.get(titleId) === hash && !cache.has(hash)
      ? [{ hash, vector: Array.from(pool.data.vectors.get(titleId)!) }]
      : [];
  });
  if (fresh.length) append(join(dirOf(candidate), 'vectors.jsonl'), fresh);
  return fresh.length;
}

// ---------------------------------------------------------------- the clients

type Answer = { vectors: number[][]; tokens: number };
type Embed = (texts: string[]) => Promise<Answer>;

const estimate = (candidate: Candidate, text: string) =>
  Math.ceil((text.length + (candidate.client === 'voyage' ? 0 : GEMINI_PREFIX.length)) / CHARS_PER_TOKEN);

function secret(name: 'VOYAGE_API_KEY' | 'GEMINI_API_KEY'): string {
  const value = process.env[name];
  // fetch quotes a malformed header value in its error, and here that is the key
  if (!value || !/^[\x21-\x7e]+$/.test(value)) throw new Error(`${name} is not set, or holds a space or a line break`);
  return value;
}

const voyageResponse = z.object({
  data: z.array(z.object({ index: z.int(), embedding: z.array(z.number()) })),
  usage: z.object({ total_tokens: z.int().nonnegative() }),
});

class RateLimited extends Error {}

function voyage({ model, dimension }: Candidate): Embed {
  const apiKey = secret('VOYAGE_API_KEY');
  return async (input) => {
    const response = await fetch('https://api.voyageai.com/v1/embeddings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, input, input_type: 'document', output_dimension: dimension, truncation: false }),
      signal: AbortSignal.timeout(120_000),
    });
    if (response.status === 429 || response.status >= 500) throw new RateLimited(`Voyage returned HTTP ${response.status}`);
    // The body is not printed: a provider may quote the key back
    if (!response.ok) throw new Error(`Voyage returned HTTP ${response.status}`);
    const { data, usage } = voyageResponse.parse(await response.json());
    return { vectors: data.toSorted((a, b) => a.index - b.index).map((one) => one.embedding), tokens: usage.total_tokens };
  };
}

async function local(): Promise<Embed> {
  const { AutoConfig, AutoModel, AutoTokenizer, env } = await import('@huggingface/transformers');
  env.cacheDir = join(root, '.private', 'embeddings', 'hf-cache');
  const repo = 'onnx-community/embeddinggemma-2-ONNX';
  // Text only: without these the vision and audio encoders are loaded too
  const config = await AutoConfig.from_pretrained(repo);
  Object.assign(config, { vision_config: null, audio_config: null });
  const session_options = { intraOpNumThreads: 6, enableCpuMemArena: false, enableMemPattern: false };
  const model = await AutoModel.from_pretrained(repo, { config, dtype: 'q8', session_options });
  const tokenizer = await AutoTokenizer.from_pretrained(repo);
  return async (texts) => {
    const inputs = tokenizer(texts.map((text) => GEMINI_PREFIX + text), { padding: true, truncation: true });
    const { sentence_embedding } = await model(inputs);
    const mask = inputs.attention_mask.tolist() as bigint[][];
    return {
      vectors: sentence_embedding.tolist() as number[][],
      tokens: mask.flat().reduce((sum, bit) => sum + Number(bit), 0),
    };
  };
}

async function clientOf(candidate: Candidate, expected: Map<string, number>): Promise<Embed> {
  if (args['stand-in']) {
    return async (texts) => ({
      vectors: texts.map(() => Array<number>(candidate.dimension).fill(1)),
      tokens: texts.reduce((sum, text) => sum + 5 * expected.get(text)!, 0),
    });
  }
  if (candidate.client === 'local') return local();
  if (!args.paid) throw new Error(`refused: ${candidate.model} is a hosted API. Pass --paid to call it`);
  if (candidate.client === 'voyage') return voyage(candidate);
  const apiKey = secret('GEMINI_API_KEY');
  return (texts) => embedDocuments(texts, { apiKey });
}

// ---------------------------------------------------------------- the runs

const dollars = (tokens: number, price: number) => `$${((tokens * price) / 1e6).toFixed(4)}`;

function pendingOf(pool: Pool, candidate: Candidate) {
  const cache = cacheOf(candidate);
  const pending = [...new Set(textsOf(pool, candidate).values())].filter((text) => !cache.has(hashOf(text)));
  return { pending, expected: new Map(pending.map((text) => [text, estimate(candidate, text)])) };
}

const sum = (values: Iterable<number>) => [...values].reduce((total, value) => total + value, 0);

async function embed(pool: Pool, candidate: Candidate) {
  if (candidate.name === 'present' && !args['stand-in']) {
    console.log(`${candidate.name}: ${await exportStored(pool, candidate)} stored vectors saved, free`);
  }
  const { pending, expected } = pendingOf(pool, candidate);
  const total = sum(expected.values());
  const limit = STOP_AT * total;
  console.log(
    `${candidate.name}: ${pending.length} documents to embed, estimate ${total} tokens, ${dollars(total, candidate.price)}; ` +
      `stops at ${limit} tokens`,
  );
  if (!pending.length) return;
  const run = await clientOf(candidate, expected);
  // The local model pads a batch to its longest document
  const queue = candidate.client === 'local' ? pending.toSorted((a, b) => a.length - b.length) : [...pending];
  const size = candidate.client === 'local' ? 4 : 100;
  let spent = 0;
  let done = 0;
  let failingSince = 0;
  let wait = SLOW_INTERVAL_MS;
  let slow = false;
  let sentAt = 0;
  const started = Date.now();
  const record = () =>
    append(join(dirOf(candidate), 'runs.jsonl'), [
      { documents: done, estimatedTokens: total, tokens: spent, seconds: (Date.now() - started) / 1000 },
    ]);
  try {
    while (done < queue.length) {
      let batch = queue.slice(done, done + size);
      if (slow) {
        let tokens = 0;
        batch = batch.filter((text, i) => (tokens += expected.get(text)!) <= SLOW_BATCH_TOKENS || i === 0);
        await sleep(Math.max(0, sentAt + SLOW_INTERVAL_MS - Date.now()));
        sentAt = Date.now();
      }
      const next = sum(batch.map((text) => expected.get(text)!));
      if (spent + next > limit) throw new Error(`stopped: ${spent} tokens spent, the next batch would pass ${limit}`);
      let answer: Answer;
      try {
        answer = await run(batch);
      } catch (error) {
        // A connection that drops or stalls is worth asking again, like a refusal for now
        const passing =
          error instanceof RateLimited ||
          error instanceof TypeError ||
          (error instanceof DOMException && error.name === 'TimeoutError');
        if (candidate.client !== 'voyage' || !passing) throw error;
        failingSince ||= Date.now();
        if (Date.now() - failingSince > GIVE_UP_MS) {
          throw new Error(`stopped: ${(error as Error).message} for hours. What is saved is kept: run again to go on`, { cause: error });
        }
        console.log(`  ${new Date().toISOString().slice(11, 19)} ${(error as Error).message}, ${done} done`);
        slow = true;
        await sleep(wait);
        wait = Math.min(MAX_WAIT_MS, wait * 1.5);
        continue;
      }
      if (answer.vectors.length !== batch.length || answer.vectors.some((v) => v.length !== candidate.dimension)) {
        throw new Error('the answer does not match the batch');
      }
      failingSince = 0;
      wait = SLOW_INTERVAL_MS;
      spent += answer.tokens || next;
      append(
        join(dirOf(candidate), 'vectors.jsonl'),
        batch.map((text, i) => ({ hash: hashOf(text), vector: answer.vectors[i]! })),
      );
      done += batch.length;
      if (spent > limit) throw new Error(`stopped: ${spent} tokens spent, past ${limit}`);
      if (done % 250 < batch.length) console.log(`  ${done} of ${queue.length}, ${spent} tokens`);
    }
  } finally {
    record();
    console.log(
      `${candidate.name}: ${done} documents, ${spent} tokens, ${dollars(spent, candidate.price)}, ` +
        `${((Date.now() - started) / 1000).toFixed(0)} s`,
    );
  }
}

// ---------------------------------------------------------------- the report

const similarity: Variant = {
  name: 'similarity',
  rerank: false,
  settings: { w_quality: 0, w_fresh: 0, w_intent: 0, w_curator: 0, w_people: 0, w_concept: 0, anti_weight: 0 },
};
const modes: Variant[] = [similarity, { name: 'engine' }, { name: 'engine, no dislike penalty', settings: { anti_weight: 0 } }];

function vectorsOf(pool: Pool, candidate: Candidate) {
  const cache = cacheOf(candidate);
  return new Map(
    [...textsOf(pool, candidate)].map(([titleId, text]) => {
      const vector = cache.get(hashOf(text));
      if (!vector) throw new Error(`${candidate.name}: not embedded yet`);
      return [titleId, Float32Array.from(vector)];
    }),
  );
}

type Order = ReturnType<typeof orderRanks>;

/** Every scored quarter of the data's phases, joined. */
function order(data: FullData, viewer: Viewer, phases: readonly Phase[], date: Date): Order {
  const parts = phases.map((phase) => orderRanks(data, viewer, modes, phase, date));
  return {
    pairs: parts.flatMap((part) => part.pairs),
    titles: parts.flatMap((part) => part.titles),
    found: modes.map((_, i) => parts.flatMap((part) => part.found[i]!)),
  };
}

/** One mode under the present vectors against the same mode under a candidate's. */
function both(a: Order, b: Order, mode: number): Order {
  if (a.titles.join() !== b.titles.join() || a.pairs.length !== b.pairs.length) throw new Error('the pools differ');
  return { ...a, pairs: a.pairs.map((pair, i) => ({ ...pair, scores: [pair.scores[mode]!, b.pairs[i]!.scores[mode]!] })) };
}

/** `orderFigures`, with favourite over liked for films and series too. */
function figuresOf(data: FullData, ranks: Order, index: number): Figure[] {
  const types = new Map(data.titles.map((title) => [title.imdbId, title.type]));
  const byType = (['movie', 'series'] as const).map((type) => {
    const pairs = ranks.pairs.filter((one) => one.pair.every((id) => types.get(id) === type));
    const figure = orderFigures(data, { ...ranks, pairs }, index).at(-1)!;
    return { ...figure, name: `favourite/liked ${type === 'movie' ? 'films' : 'series'}` };
  });
  return [...orderFigures(data, ranks, index), ...byType];
}

const line = (name: string, ...cells: string[]) => `  ${name.padEnd(28)}${cells.map((one) => one.padEnd(24)).join('')}`.trimEnd();

const digitsOf = (name: string) => (name.startsWith('median') ? 0 : 3);

const figureLine = ({ name, base, other, difference }: Figure) =>
  line(name, cell(base, digitsOf(name)), cell(other, digitsOf(name)), cell(difference, digitsOf(name), true));

/** How many of the pool's titles have no vector under the candidate yet. */
function missing(pool: Pool, candidate: Candidate) {
  const cache = cacheOf(candidate);
  return [...textsOf(pool, candidate).values()].filter((text) => !cache.has(hashOf(text))).length;
}

async function report(pool: Pool) {
  const phase: Phase = args.reserve ? 'reserve' : 'sealed';
  const phases: Phase[] = args.reserve ? ['reserve'] : ['open', 'sealed'];
  // After every answer it was run on. A rerun with later answers needs a later date, or they all have age 0
  const date = new Date('2026-12-26T21:00:00Z');
  const absent = candidates.flatMap((candidate) => {
    const count = missing(pool, candidate);
    return count ? [{ candidate, count }] : [];
  });
  // Before the reserved answers are marked as read: they are read once, for every candidate together
  if (absent.length && !args['allow-missing']) {
    throw new Error(`not embedded: ${absent.map((one) => one.candidate.name).join(', ')}`);
  }
  const marker = join(outDir, 'reserve-read-at.txt');
  if (args.reserve) {
    if (existsSync(marker)) throw new Error(`the reserved answers were read already: ${readFileSync(marker, 'utf8')}`);
    writeFileSync(marker, new Date().toISOString(), { mode: 0o600 });
  }

  const stripped = phaseData(pool.data, phase);
  const sides = candidates
    .filter((candidate) => absent.every((one) => one.candidate !== candidate))
    .map((candidate) => ({ candidate, data: withVectors(stripped, vectorsOf(pool, candidate)) }));
  const types = new Map(pool.data.titles.map((title) => [title.imdbId, title.type]));
  const films = pool.ids.filter((id) => types.get(id) === 'movie').length;
  console.log(
    `phase ${args.reserve ? 'reserve' : 'open (every answer but the reserved half)'}; pool ${pool.ids.length} titles ` +
      `(${films} films, ${pool.ids.length - films} series), ${pool.named} named by library, answers or marks`,
  );
  for (const { candidate, data } of sides) console.log(line(candidate.name, `${data.vectors.size} vectors`));
  for (const { candidate, count } of absent) console.log(line(candidate.name, `not measured: ${count} titles not embedded`));

  for (const [v, viewer] of pool.data.inputs.viewers.entries()) {
    const measured = sides.map(({ candidate, data }) => {
      const started = Date.now();
      const out = {
        name: candidate.name,
        data,
        order: order(data, viewer, phases, date),
        recall: args.reserve ? undefined : modes.map((mode) => hiddenRanks(data, viewer, mode)),
      };
      console.error(`viewer-${v + 1} ${candidate.name} ranked in ${Math.round((Date.now() - started) / 1000)} s`);
      return out;
    });
    const [base, ...others] = measured;
    for (const [m, mode] of modes.entries()) {
      console.log(`\n### viewer-${v + 1}, ${mode.name}`);
      const own = both(base!.order, base!.order, m);
      const count = (found: boolean[]) => `${found.filter(Boolean).length} of ${found.length}`;
      console.log(
        `present vectors: ${own.titles.length} held out answers, ${own.pairs.filter((p) => p.kind === 'liked').length} ` +
          `liked/disliked pairs, ${own.pairs.filter((p) => p.kind === 'favourite').length} favourite/liked pairs; ` +
          `liked in the top 100: ${count(base!.order.found[m]!)}`,
      );
      for (const figure of figuresOf(base!.data, own, 0)) console.log(line(figure.name, cell(figure.base, 3)));
      if (base!.recall) {
        const { figures, hits, hidden } = recallFigures(base!.recall[m]!, base!.recall[m]!);
        console.log(line('hits@100', `${hits[0]} of ${hidden}`, `pool ${base!.recall[m]![0]?.poolSize}`));
        for (const figure of figures) console.log(line(figure.name, cell(figure.base, digitsOf(figure.name))));
      }
      for (const other of others) {
        console.log(`\n${other.name} against present`);
        console.log(line('figure', 'present', other.name, 'difference'));
        console.log(line('liked in the top 100', count(base!.order.found[m]!), count(other.order.found[m]!)));
        for (const figure of figuresOf(base!.data, both(base!.order, other.order, m), 1)) console.log(figureLine(figure));
        if (base!.recall) {
          const { figures, hits, hidden, gained, lost } = recallFigures(base!.recall[m]!, other.recall![m]!);
          console.log(line('hits@100', `${hits[0]} of ${hidden}`, `${hits[1]} of ${hidden}`, `${gained} gained, ${lost} lost`));
          for (const figure of figures) console.log(figureLine(figure));
        }
      }
    }
  }
}

async function main() {
  const pool = await loadPool();
  if (args.plan) {
    console.log(`pool ${pool.ids.length}, of which named ${pool.named}`);
    for (const candidate of candidates) {
      const { pending, expected } = pendingOf(pool, candidate);
      const all = [...textsOf(pool, candidate).values()].reduce((total, text) => total + estimate(candidate, text), 0);
      const free = candidate.name === 'present' ? ' (stored vectors are saved first, free)' : '';
      console.log(
        `${candidate.name}: ${pending.length} to embed, ${sum(expected.values())} tokens, ` +
          `${dollars(sum(expected.values()), candidate.price)}; whole pool ${all} tokens, ` +
          `catalogue of ${CATALOGUE}: ${dollars((all / pool.ids.length) * CATALOGUE, candidate.price)}${free}`,
      );
    }
  }
  if (args.embed) {
    const chosen = args.embed === 'all' ? candidates : candidates.filter((one) => one.name === args.embed);
    if (!chosen.length) throw new Error(`a candidate is one of ${candidates.map((one) => one.name).join(', ')}`);
    for (const candidate of chosen) await embed(pool, candidate);
  }
  if (args.report) await report(pool);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeDb);

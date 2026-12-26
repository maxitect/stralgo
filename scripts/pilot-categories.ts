// The pilot of T074, throwaway: Claude models sort the same titles into categories, by batches, under a spending limit.
//   tsx --env-file=.env scripts/pilot-categories.ts <command> --dir <folder>
//   select  --labels <folder> --seen <file>        picks the titles and writes their facts to <dir>/titles.json
//   count   --run <name> --set <set> --model ...   counts the tokens for nothing and prints the most a run can cost
//   submit  (as count)                             reserves that and sends the batch
//   collect --run <name>                           waits for the batch, keeps the raw replies, books the real cost
//   score   --labels <folder> --runs <a,b>         precision and recall
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { meanOverCategories, namedTitles, score, scoreByCategory, type Label } from '../src/backtest/categories.js';
import { spendingLedger } from '../src/backtest/spending.js';
import { closeDb, getDb } from '../src/db/index.js';
import { genres, keywords, titleGenres, titleImdbGenres, titleKeywords, titles } from '../src/db/schema/index.js';
import { concepts } from '../src/engine/concepts.js';
import {
  categoriesInput,
  categoriesPrompt,
  categoriesReplyFormat,
  categoriesReplySchema,
  type TitleFacts,
} from '../src/sources/categories.js';

const LIMIT_USD = 13;
const TEST_TITLES = 600;
// USD per million tokens in a batch: https://platform.claude.com/docs/en/about-claude/pricing, 26 December 2026
const PRICES = {
  'claude-haiku-5-5': { input: 0.05, output: 0.25 },
  'claude-sonnet-5-6': { input: 1, output: 5 },
  'claude-opus-5-6': { input: 2, output: 10 },
};
// The cases that started the ticket: the film Snatch and the series Sherlock
const NAMED = ['tt0208092', 'tt1475582'];

const { positionals, values: args } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: 'string' },
    labels: { type: 'string' },
    seen: { type: 'string' },
    run: { type: 'string' },
    runs: { type: 'string' },
    set: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string', default: 'medium' },
    size: { type: 'string', default: '10' },
    'max-tokens': { type: 'string' },
  },
});
const need = (name: keyof typeof args) => args[name] ?? fail(`--${name} is missing`);
function fail(message: string): never {
  throw new Error(message);
}
const dir = need('dir');
const path = (...parts: string[]) => join(dir, ...parts);
const ledger = spendingLedger(path('ledger.jsonl'), LIMIT_USD);

const jsonLines = <T>(file: string, schema: z.ZodType<T>) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => schema.parse(JSON.parse(line)));
const judgements = () =>
  jsonLines(
    join(need('labels'), 'judgements-building.jsonl'),
    z.object({
      imdb_id: z.string(),
      concept: z.string(),
      verdict: z.enum(['about it', 'occurs in it', 'wrong', 'do not know']),
    }),
  ).filter(({ verdict }) => verdict !== 'do not know');
const wholeTitles = () =>
  jsonLines(
    join(need('labels'), 'whole-titles-building.jsonl'),
    z.object({ imdb_id: z.string(), concepts: z.array(z.string()) }),
  );

type Facts = TitleFacts & { id: string };
type Selection = { facts: Facts[]; sets: Record<string, string[]> };
const selection = () => JSON.parse(readFileSync(path('titles.json'), 'utf8')) as Selection;
const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/**
 * Titles that even out the labels per category: the next one is always the title with the most labels in categories
 * that have few so far. The verdicts are not looked at.
 */
function evenly(pool: Map<string, string[]>, size: number, chosen: string[]) {
  const have = new Map<string, number>();
  const add = (id: string) => pool.get(id)?.forEach((concept) => have.set(concept, (have.get(concept) ?? 0) + 1));
  chosen.forEach(add);
  const picked = [...chosen];
  const left = new Map([...pool].filter(([id]) => !chosen.includes(id)).sort(([a], [b]) => hash(a).localeCompare(hash(b))));
  const worth = (labels: string[]) => labels.reduce((sum, concept) => sum + 1 / (1 + (have.get(concept) ?? 0)), 0);
  while (picked.length < size && left.size) {
    const [id] = [...left].reduce((best, next) => (worth(next[1]) > worth(best[1]) ? next : best));
    picked.push(id);
    add(id);
    left.delete(id);
  }
  return picked;
}

async function select() {
  const pool = new Map<string, string[]>();
  for (const { imdb_id: id, concept } of judgements()) pool.set(id, [...(pool.get(id) ?? []), concept]);
  const seen = readFileSync(need('seen'), 'utf8').split('\n').filter(Boolean);
  const tuning = evenly(pool, 200, seen);
  const whole = wholeTitles().map(({ imdb_id: id }) => id);
  const rest = new Map([...pool].filter(([id]) => !tuning.includes(id)));
  const test = evenly(rest, TEST_TITLES, whole.filter((id) => !tuning.includes(id)));

  const ids = [...tuning, ...test, ...NAMED];
  const db = getDb();
  const rows = await db.select().from(titles).where(inArray(titles.imdbId, ids));
  const tmdbGenres = await db
    .select({ id: titleGenres.titleId, name: genres.name })
    .from(titleGenres)
    .innerJoin(genres, eq(genres.id, titleGenres.genreId))
    .where(inArray(titleGenres.titleId, ids));
  const imdbGenres = await db.select().from(titleImdbGenres).where(inArray(titleImdbGenres.titleId, ids));
  const words = await db
    .select({ id: titleKeywords.titleId, name: keywords.name })
    .from(titleKeywords)
    .innerJoin(keywords, eq(keywords.id, titleKeywords.keywordId))
    .where(inArray(titleKeywords.titleId, ids));
  const namesOf = (list: { id: string; name: string }[], id: string) =>
    list.flatMap((each) => (each.id === id ? [each.name] : [])).sort();
  const facts = rows.map((row): Facts => ({
    id: row.imdbId,
    name: row.name,
    year: row.releaseDate ? Number(row.releaseDate.slice(0, 4)) : null,
    type: row.type === 'movie' ? 'film' : 'series',
    genres: [
      ...new Set([
        ...namesOf(tmdbGenres, row.imdbId),
        ...namesOf(imdbGenres.map(({ titleId, genre }) => ({ id: titleId, name: genre })), row.imdbId),
      ]),
    ],
    keywords: namesOf(words, row.imdbId),
    overview: row.overview,
  }));
  const known = new Set(facts.map(({ id }) => id));
  const shuffled = (list: string[]) =>
    list.filter((id) => known.has(id)).sort((a, b) => hash(`order ${a}`).localeCompare(hash(`order ${b}`)));
  const sets = { tuning: shuffled(tuning), test: [...shuffled(test), ...NAMED], named: NAMED };
  writeFileSync(path('titles.json'), JSON.stringify({ facts, sets } satisfies Selection, null, 1));
  console.log(Object.fromEntries(Object.entries(sets).map(([name, list]) => [name, list.length])));
}

const runSchema = z.object({
  model: z.enum(Object.keys(PRICES) as (keyof typeof PRICES)[]),
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']),
  maxTokens: z.number(),
  set: z.string(),
  definitions: z.string(),
  groups: z.array(z.array(z.string())),
  inputTokens: z.number(),
  mostUsd: z.number(),
  reservedAt: z.string().optional(),
  batchId: z.string().optional(),
});
type Run = z.infer<typeof runSchema>;
const readRun = (name: string) => runSchema.parse(JSON.parse(readFileSync(path(name, 'run.json'), 'utf8')));
const writeRun = (name: string, run: Run) => writeFileSync(path(name, 'run.json'), JSON.stringify(run, null, 1));

// `logLevel` off, so that ANTHROPIC_LOG cannot print a request
const client = (maxRetries: number) =>
  new Anthropic({
    apiKey: process.env.ANTHROPIC_API_KEY || fail('ANTHROPIC_API_KEY is not set'),
    authToken: null,
    logLevel: 'off',
    maxRetries,
  });

function request({ model, effort, maxTokens }: Pick<Run, 'model' | 'effort' | 'maxTokens'>, group: readonly string[]) {
  const byId = new Map(selection().facts.map(({ id, ...facts }) => [id, facts]));
  return {
    model,
    max_tokens: maxTokens,
    system: categoriesPrompt,
    output_config: { effort, format: categoriesReplyFormat },
    messages: [{ role: 'user' as const, content: categoriesInput(group.map((id) => byId.get(id)!)) }],
  };
}

async function plan(): Promise<Run> {
  const ids = selection().sets[need('set')] ?? fail('No such set');
  const size = Number(args.size);
  const settings = runSchema
    .pick({ model: true, effort: true, maxTokens: true })
    .parse({ model: need('model'), effort: args.effort, maxTokens: Number(need('max-tokens')) });
  const groups = Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => ids.slice(i * size, (i + 1) * size));
  let inputTokens = 0;
  // Free: https://platform.claude.com/docs/en/build-with-claude/token-counting
  for (let i = 0; i < groups.length; i += 8) {
    const counted = await Promise.all(
      groups.slice(i, i + 8).map(async (group) => {
        const { model, system, output_config, messages } = request(settings, group);
        return (await client(6).messages.countTokens({ model, system, output_config, messages })).input_tokens;
      }),
    );
    inputTokens += counted.reduce((sum, tokens) => sum + tokens, 0);
  }
  const price = PRICES[settings.model];
  const mostUsd = (inputTokens * 1.05 * price.input + groups.length * settings.maxTokens * price.output) / 1e6;
  const definitions = hash(categoriesPrompt + JSON.stringify(categoriesReplyFormat));
  return { ...settings, set: need('set'), definitions, groups, inputTokens, mostUsd };
}

const summary = ({ groups, ...run }: Run) => ({ ...run, titles: groups.flat().length, requests: groups.length });

async function submit() {
  const name = need('run');
  if (ledger.byRun().has(name)) {
    if (readRun(name).batchId) return console.log(`${name} was sent before: collect it`);
    return adopt(name);
  }
  const run = await plan();
  ledger.reserve(name, run.mostUsd);
  mkdirSync(path(name));
  const reserved = { ...run, reservedAt: new Date().toISOString() };
  writeRun(name, reserved);
  const requests = run.groups.map((group, index) => ({ custom_id: `group-${index}`, params: request(run, group) }));
  // Sent once: a repeat after a lost reply would be a second batch, and paid for twice
  const batch = await client(0).messages.batches.create({ requests });
  writeRun(name, { ...reserved, batchId: batch.id });
  console.log(summary({ ...reserved, batchId: batch.id }));
}

/** After a lost reply: the batch that the API did make, if there is one. */
async function adopt(name: string) {
  const run = readRun(name);
  const ours = new Set([...ledger.byRun().keys()].map((each) => readRun(each).batchId));
  const batches = await client(6).messages.batches.list({ limit: 20 });
  const lost = batches.data.filter(({ id, created_at: at }) => !ours.has(id) && Date.parse(at) >= Date.parse(run.reservedAt!) - 5000);
  if (lost.length > 1) fail(`More than one unknown batch: ${lost.map(({ id }) => id).join(', ')}`);
  if (lost[0]) {
    writeRun(name, { ...run, batchId: lost[0].id });
    return console.log(`Found the batch of ${name}`);
  }
  // Nothing was made, so nothing is paid: the reservation stands and the same requests go out
  const requests = run.groups.map((group, index) => ({ custom_id: `group-${index}`, params: request(run, group) }));
  const batch = await client(0).messages.batches.create({ requests });
  writeRun(name, { ...run, batchId: batch.id });
  console.log(`Sent ${name}`);
}

const usageSchema = z.object({
  input_tokens: z.number(),
  output_tokens: z.number(),
  cache_creation_input_tokens: z.number().nullish(),
  cache_read_input_tokens: z.number().nullish(),
});
const resultSchema = z.object({
  custom_id: z.string(),
  result: z.object({
    type: z.string(),
    message: z
      .object({
        stop_reason: z.string().nullable(),
        content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
        usage: usageSchema,
      })
      .optional(),
  }),
});
const results = (name: string) => jsonLines(path(name, 'results.jsonl'), resultSchema);

function used(name: string) {
  const { model, groups } = readRun(name);
  const sum = { input: 0, output: 0 };
  for (const { result } of results(name)) {
    if (!result.message) continue;
    const { usage } = result.message;
    // No request sets a cache, so these two are nought
    sum.input += usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    sum.output += usage.output_tokens;
  }
  const usd = (sum.input * PRICES[model].input + sum.output * PRICES[model].output) / 1e6;
  return { ...sum, usd, usdPerTitle: usd / groups.flat().length };
}

async function collect() {
  const name = need('run');
  const { batchId } = readRun(name);
  if (!batchId) fail(`${name} has no batch: submit it again`);
  if (!existsSync(path(name, 'results.jsonl'))) {
    const api = client(6);
    for (;;) {
      // The network here drops now and then, and a batch goes on without it
      const batch = await api.messages.batches.retrieve(batchId!).catch(() => undefined);
      if (batch?.processing_status === 'ended') break;
      await sleep(20_000);
    }
    const partial = path(name, 'results.partial');
    rmSync(partial, { force: true });
    for await (const line of await api.messages.batches.results(batchId!)) appendFileSync(partial, `${JSON.stringify(line)}\n`);
    renameSync(partial, path(name, 'results.jsonl'));
  }
  const cost = used(name);
  if (ledger.byRun().get(name)?.kind === 'reserved') ledger.settle(name, cost.usd);
  console.log(name, cost, `total $${ledger.total().toFixed(4)}`);
}

/** What the model answered, and which titles have no usable answer. */
function answers(name: string) {
  const { groups } = readRun(name);
  const named = new Map<string, Set<string>>();
  for (const { custom_id: id, result } of results(name)) {
    const group = groups[Number(id.replace('group-', ''))]!;
    const text = result.message?.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
    if (result.message?.stop_reason !== 'end_turn' || !text) {
      console.log(`${name}: ${id} ended with ${result.message?.stop_reason ?? result.type}`);
      continue;
    }
    for (const [titleId, names] of namedTitles(group, categoriesReplySchema.parse(JSON.parse(text)))) named.set(titleId, names);
  }
  return { named, missing: groups.flat().filter((id) => !named.has(id)) };
}

const percent = (value: number) => `${(100 * value).toFixed(1)}%`;
const shown = ({ hits, total, share, low, high }: ReturnType<typeof score>['precision']) =>
  `${percent(share)} (${percent(low)} to ${percent(high)}; ${hits}/${total})`;

function report() {
  const inGenres = new Set(concepts.slice(0, concepts.findIndex(({ slug }) => slug === 'politics')).map(({ slug }) => slug));
  const all = new Set(concepts.map(({ slug }) => slug));
  const pairs = judgements().map(({ imdb_id: titleId, concept: category, verdict }): Label => ({
    titleId,
    category,
    about: verdict === 'about it',
  }));
  // A whole title was judged for every genre and theme, though not for the universes
  const whole = wholeTitles().flatMap(({ imdb_id: titleId, concepts: about }) =>
    concepts.map(({ slug }): Label => ({ titleId, category: slug, about: about.includes(slug) })),
  );
  const parts: [string, (label: Label) => boolean][] = [
    ['genres', ({ category }) => inGenres.has(category)],
    ['themes', ({ category }) => all.has(category) && !inGenres.has(category)],
    ['universes', ({ category }) => !all.has(category)],
  ];
  const tables = new Map<string, ReturnType<typeof scoreByCategory>>();
  for (const name of need('runs').split(',')) {
    const { named, missing } = answers(name);
    console.log(`\n${name}`, summary(readRun(name)), used(name));
    console.log(`answered ${named.size}, no answer ${missing.length}, categories a title ${(
      [...named.values()].reduce((sum, names) => sum + names.size, 0) / named.size
    ).toFixed(2)}`);
    for (const [kind, labels] of [['pairs', pairs], ['whole titles', whole]] as const) {
      for (const [part, test] of parts) {
        const some = labels.filter(test);
        const { precision, recall } = score(some, named);
        if (!recall.total) continue;
        const means = meanOverCategories(some, named);
        console.log(
          `${kind}, ${part}: precision ${shown(precision)}, recall ${shown(recall)}, ` +
            `means ${percent(means.precision)} and ${percent(means.recall)}`,
        );
      }
    }
    tables.set(name, scoreByCategory(pairs, named));
    for (const id of NAMED) if (named.has(id)) console.log(id, [...named.get(id)!].join(', '));
  }
  console.log(`\ncategory | ${[...tables.keys()].map((name) => `${name} precision | recall`).join(' | ')}`);
  for (const category of new Set([...tables.values()].flatMap((table) => [...table.keys()]))) {
    const cells = [...tables.values()].map((table) => {
      const { precision, recall } = table.get(category)!;
      return [precision, recall].map(({ hits, total, share }) => `${total && share < 0.8 ? '!' : ''}${hits}/${total}`).join(' | ');
    });
    console.log(`${category} | ${cells.join(' | ')}`);
  }
}

const commands: Record<string, () => unknown> = {
  select,
  count: async () => console.log(summary(await plan())),
  submit,
  collect,
  score: report,
};
mkdirSync(dir, { recursive: true });
try {
  await (commands[positionals[0] ?? ''] ?? fail('Which command?'))();
} catch (error) {
  // An API error's message can echo the request
  console.error(error instanceof Anthropic.APIError ? `Claude API: ${error.status ?? 'no connection'} ${error.type ?? ''}` : error);
  process.exitCode = 1;
} finally {
  await closeDb();
}

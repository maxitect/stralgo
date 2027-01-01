// Tunes what Jev is asked about a category against labels (SPEC §8.3, D63). Paid, and run by a person alone.
//   tsx --env-file=.env scripts/tune-jev.ts --labels <file> --out <folder> [--most 20]              what it would do and cost
//   tsx --env-file=.env scripts/tune-jev.ts --labels <file> --out <folder> [--most 20] --limit <USD>
// Labels: { title, category, belongs } a line. What people put right in the app is added to them, and goes before them.
// The titles are split by a hash of their id: Jev's mistakes on the first part make a change, the second part says
// whether it is kept, and the third is asked once at the end. Every answer is stored in the folder as it comes, and the
// same command goes on from there. It changes no code: the wordings that did better are written to <folder>/tuned.json,
// for `src/sources/jev-questions.ts`. An example may be a title that somebody here put right: look them through before
// a wording goes into a public repository. `--stand-in <url>` sends everything there instead, to prove the limit.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { readCorrections, readFacts } from '../src/db/categories.js';
import { closeDb, FIRST_HOUSEHOLD, householdDb } from '../src/db/index.js';
import { conceptNames } from '../src/engine/concepts.js';
import { params } from '../src/engine/params.js';
import { categoryModel, costUsd, RefusedError } from '../src/sources/category-api.js';
import { jevClient, mostJevUsd } from '../src/sources/jev.js';
import { type JevQuestion, jevQuestions } from '../src/sources/jev-questions.js';

// What these measure is the first household's
const db = householdDb(FIRST_HOUSEHOLD);

const { values: args } = parseArgs({
  options: {
    labels: { type: 'string' },
    out: { type: 'string' },
    limit: { type: 'string' },
    most: { type: 'string', default: '20' },
    'stand-in': { type: 'string' },
  },
});
if (!args.labels || !args.out) throw new Error('--labels and --out are needed');
const out = args.out;
mkdirSync(out, { recursive: true });
const lines = <T>(file: string, schema: z.ZodType<T>) =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => schema.parse(JSON.parse(line)))
    : [];

type Label = { title: string; category: string; belongs: boolean };
type Part = 'learn' | 'keep' | 'check';
const partOf = (title: string): Part => {
  const place = Number.parseInt(createHash('sha256').update(`tune ${title}`).digest('hex').slice(0, 8), 16) % 100;
  return place < 35 ? 'learn' : place < 60 ? 'keep' : 'check';
};

const given = lines(args.labels, z.object({ title: z.string(), category: z.string(), belongs: z.boolean() }));
const byHand = (await readCorrections(db, Object.keys(jevQuestions))).map(({ titleId, category, belongs }) => ({ title: titleId, category, belongs }));
const labels = [...new Map([...given, ...byHand].map((one) => [`${one.title} ${one.category}`, one])).values()];
const facts = await readFacts([...new Set(labels.map(({ title }) => title))]);
await closeDb();
const known = labels.filter(({ title, category }) => facts.has(title) && category in jevQuestions);
const enough = [...Map.groupBy(known, ({ category }) => category)].flatMap(([category, its]) => {
  const yes = its.filter(({ belongs }) => belongs).length;
  return Math.min(yes, its.length - yes) >= params.jev_tune_min_labels ? [category] : [];
});
const usable = known.filter(({ category }) => enough.includes(category));

// What is spent: booked at the most it can cost before it is sent, and at the real cost once that is known. A lost reply
// stays booked in full
const ledger = join(out, 'ledger.jsonl');
const spent = new Map(lines(ledger, z.object({ id: z.string(), usd: z.number() })).map(({ id, usd }) => [id, usd]));
const total = () => [...spent.values()].reduce((sum, usd) => sum + usd, 0);
const book = (id: string, usd: number) => {
  spent.set(id, usd);
  appendFileSync(ledger, `${JSON.stringify({ id, usd })}\n`);
};
const limit = Number(args.limit ?? 0);
class LimitError extends Error {}
let requests = 0;

/** One paid request, booked before it is sent. */
async function pay<T>(most: number, send: () => Promise<{ usd: number; value: T }>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    if (total() + most > limit) throw new LimitError(`Stopped at the limit: $${total().toFixed(4)} of $${limit} spent or booked`);
    const id = `${Date.now()}-${(requests += 1)}`;
    book(id, most);
    try {
      const { usd, value } = await send();
      book(id, usd);
      return value;
    } catch (error) {
      const passing = (error instanceof RefusedError && error.passing) || error instanceof Anthropic.RateLimitError;
      if (error instanceof RefusedError || (error instanceof Anthropic.APIError && error.status < 500)) book(id, 0);
      if (!passing || attempt === 5) throw error;
      await sleep(1000 * 2 ** attempt);
    }
  }
}

const standIn = args['stand-in'];
/** Keeps the raw reply before anything reads it. */
const recording: typeof globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const response = await fetch(standIn ? new URL(url.pathname, standIn) : url, init);
  const text = await response.text();
  appendFileSync(join(out, 'raw.jsonl'), `${JSON.stringify({ path: url.pathname, status: response.status, sent: init?.body, text })}\n`);
  return new Response(text, { status: response.status, headers: response.headers });
};
const jev = () => jevClient({ apiKey: standIn ? 'stand-in' : process.env.TYPESAFE_API_KEY, fetch: recording });
const claude = () => new Anthropic({ apiKey: standIn ? 'stand-in' : process.env.ANTHROPIC_API_KEY, authToken: null, logLevel: 'off', maxRetries: 0, fetch: recording });

const answersFile = join(out, 'answers.jsonl');
const wordingOf = (question: JevQuestion) => createHash('sha256').update(JSON.stringify(question)).digest('hex').slice(0, 12);
const keyOf = (title: string, category: string, wording: string) => `${title} ${category} ${wording}`;
const answered = new Map(
  lines(answersFile, z.object({ key: z.string(), probability: z.number() })).map(({ key, probability }) => [key, probability]),
);

/** Jev's answers to the labelled titles of the parts, by the questions given. What was asked before is not asked again. */
async function ask(questions: ReadonlyMap<string, JevQuestion>, parts: readonly Part[]) {
  const wanted = usable.filter(({ title, category }) => {
    const question = questions.get(category);
    return question && parts.includes(partOf(title)) && !answered.has(keyOf(title, category, wordingOf(question)));
  });
  const queue = [...Map.groupBy(wanted, ({ title }) => title)].values();
  let failure: unknown;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (const [title, its] of queue) {
        if (failure) return;
        const asked = Object.fromEntries(its.map(({ category }) => [category, questions.get(category)!]));
        try {
          const probabilities = await pay(mostJevUsd, async () => {
            const { usd, probabilities: by } = await jev().ask(facts.get(title)!, asked);
            return { usd, value: by?.get(1) };
          });
          for (const { category, probability } of probabilities ?? []) {
            const key = keyOf(title, category, wordingOf(asked[category]!));
            answered.set(key, probability);
            appendFileSync(answersFile, `${JSON.stringify({ key, probability })}\n`);
          }
        } catch (error) {
          failure ??= error;
        }
      }
    }),
  );
  if (failure) throw failure;
}

type Scored = Label & { probability: number };
const scored = (category: string, question: JevQuestion, part: Part): Scored[] =>
  usable.flatMap((label) => {
    if (label.category !== category || partOf(label.title) !== part) return [];
    const probability = answered.get(keyOf(label.title, category, wordingOf(question)));
    return probability === undefined ? [] : [{ ...label, probability }];
  });
const isWrong = ({ belongs, probability }: Scored) => probability >= params.jev_cut !== belongs;
const errors = (rows: readonly Scored[]) => rows.filter(isWrong).length;
const brier = (rows: readonly Scored[]) => rows.reduce((sum, { belongs, probability }) => sum + (probability - Number(belongs)) ** 2, 0) / rows.length;

const labelOf = (title: string) => `${facts.get(title)!.name} (${facts.get(title)!.year})`;
/** The mistakes Jev is surest of, as many of each kind. */
function mistakes(rows: readonly Scored[], each: number) {
  const wrong = rows.filter(isWrong).sort((a, b) => Math.abs(b.probability - Number(b.belongs)) - Math.abs(a.probability - Number(a.belongs)));
  return [true, false].flatMap((belongs) => wrong.filter((one) => one.belongs === belongs).slice(0, each));
}

const rewriteSchema = z.object({ diagnosis: z.string(), yes: z.string(), no: z.string() });
const rewriteFormat = { ...z.toJSONSchema(rewriteSchema), $schema: undefined };
const REWRITE = `You maintain one yes/no question that a classifier answers about a single film or series. It returns the probability of yes. It sees the title's name, year, type, genres, keywords and overview, and knows well-known titles.

A yes puts the title in a category for a household's recommendations: a person who loves the category, or never wants to see it, would expect the title to count.

Study the mistakes. Find the rule that the correct answers follow and that the present wording misses. Then rewrite what counts as yes and what counts as no. Give general rules for kinds of titles, at most 50 words each. Keep what is right in the present wording. Name no title, person or character, and add no rule about the form of the answer.`;
const REWRITE_TOKENS = 6000;

async function rewrite(category: string, question: JevQuestion, wrong: readonly Scored[]): Promise<JevQuestion | undefined> {
  const shown = wrong.map(({ title, belongs, probability }) => {
    const { name, year, type, genres, overview } = facts.get(title)!;
    return { name, year, type, genres, overview: overview?.slice(0, 400), probabilityOfYes: probability, correct: belongs ? 'yes' : 'no' };
  });
  const content = JSON.stringify({ question: question.question, yes: question.yes, no: question.no, mistakes: shown });
  const most = costUsd({ input: (Buffer.byteLength(content) + Buffer.byteLength(REWRITE)) / 2 + 500, output: REWRITE_TOKENS }, false);
  const text = await pay(most, async () => {
    const message = await claude().messages.create({
      model: categoryModel,
      max_tokens: REWRITE_TOKENS,
      system: REWRITE,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: rewriteFormat } },
      messages: [{ role: 'user', content }],
    });
    const { input_tokens: input, output_tokens: output } = message.usage;
    const said = message.stop_reason === 'end_turn' ? message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('') : '';
    return { usd: costUsd({ input, output }, false), value: said };
  });
  if (!text) return undefined;
  const { yes, no } = rewriteSchema.parse(JSON.parse(text));
  // A rule that names a title it was shown is no rule
  const names = wrong.map(({ title }) => facts.get(title)!.name.toLowerCase()).filter((name) => name.length > 5);
  if (names.some((name) => `${yes} ${no}`.toLowerCase().includes(name))) return undefined;
  return { ...question, yes, no };
}

const usd = (amount: number) => `$${amount.toFixed(4)}`;
const count = (part: Part) => usable.filter(({ title }) => partOf(title) === part).length;
const seed = new Map(enough.map((category) => [category, jevQuestions[category]!]));
// About 130 tokens a question and 250 a title, at the standard price, for the first look and four changes of the chosen
const perLabel = (130 / 1e6) * 0.042;
const estimate = perLabel * 1.5 * (count('learn') + count('keep')) + ((4 * Number(args.most)) / enough.length) * perLabel * 2.5 * usable.length + Number(args.most) * 3 * 0.02;
console.log(`${enough.length} categories have ${params.jev_tune_min_labels} labels of each kind: ${enough.sort().join(', ')}`);
console.log(`labels: ${count('learn')} to learn from, ${count('keep')} to keep a change by, ${count('check')} to check`);
console.log(`about ${usd(estimate)}, of which ${usd(total())} is spent or booked`);
writeFileSync(join(out, 'split.json'), JSON.stringify(Object.fromEntries([...new Set(usable.map(({ title }) => title))].sort().map((title) => [title, partOf(title)]))));

async function tune() {
  await ask(seed, ['learn', 'keep']);
  const seedErrors = (category: string) => errors(scored(category, seed.get(category)!, 'learn')) + errors(scored(category, seed.get(category)!, 'keep'));
  const chosen = [...enough].sort((a, b) => seedErrors(b) - seedErrors(a) || a.localeCompare(b)).slice(0, Number(args.most));
  const best = new Map(chosen.map((category) => [category, seed.get(category)!]));
  const vain = new Map<string, number>();
  for (const step of ['examples', 'rewrite', 'rewrite', 'rewrite'] as const) {
    const made = new Map<string, JevQuestion>();
    const rewritesFile = join(out, 'rewrites.jsonl');
    const kept = new Map(
      lines(rewritesFile, z.object({ key: z.string(), yes: z.string(), no: z.string() }).nullable()).flatMap((one) => (one ? [[one.key, one]] : [])),
    );
    for (const category of chosen) {
      if ((vain.get(category) ?? 0) >= 2) continue;
      const now = best.get(category)!;
      const wrong = mistakes(scored(category, now, 'learn'), step === 'examples' ? 2 : 5);
      if (!wrong.length) continue;
      if (step === 'examples') {
        const those = (belongs: boolean) => wrong.filter((one) => one.belongs === belongs).map(({ title }) => labelOf(title));
        made.set(category, { ...now, examples: { yes: those(true), no: those(false) } });
        continue;
      }
      const key = `${category} ${wordingOf(now)} ${vain.get(category) ?? 0}`;
      let next = kept.has(key) ? { ...now, yes: kept.get(key)!.yes, no: kept.get(key)!.no } : undefined;
      if (!next) {
        next = await rewrite(category, now, wrong);
        if (next) appendFileSync(rewritesFile, `${JSON.stringify({ key, yes: next.yes, no: next.no })}\n`);
      }
      if (next) made.set(category, next);
    }
    await ask(made, ['learn', 'keep']);
    for (const [category, next] of made) {
      const [before, after] = [scored(category, best.get(category)!, 'keep'), scored(category, next, 'keep')];
      const better = brier(after) < brier(before) && errors(after) <= errors(before);
      console.log(`${step} ${category}: Brier ${brier(before).toFixed(3)} to ${brier(after).toFixed(3)}, wrong ${errors(before)} to ${errors(after)} of ${after.length}${better ? ', kept' : ''}`);
      if (better) best.set(category, next);
      vain.set(category, better ? 0 : (vain.get(category) ?? 0) + (step === 'examples' ? 0 : 1));
    }
  }

  const tuned = new Map([...best].filter(([category, question]) => question !== seed.get(category)));
  await ask(new Map([...tuned.keys()].map((category) => [category, seed.get(category)!])), ['check']);
  await ask(tuned, ['check']);
  const pairs: { title: string; change: number }[] = [];
  console.log('\ncategory, on titles that nothing was built from | wrong before | wrong after | of | Brier before | after');
  for (const [category, question] of tuned) {
    const [before, after] = [scored(category, seed.get(category)!, 'check'), scored(category, question, 'check')];
    const now = new Map(after.map((one) => [one.title, one]));
    for (const one of before) if (now.has(one.title)) pairs.push({ title: one.title, change: Number(isWrong(now.get(one.title)!)) - Number(isWrong(one)) });
    console.log(`${conceptNames.get(category)} | ${errors(before)} | ${errors(after)} | ${after.length} | ${brier(before).toFixed(3)} | ${brier(after).toFixed(3)}`);
  }
  // Drawn by title, as the answers about one title hang together. A fixed seed, so that it can be repeated
  const byTitle = [...Map.groupBy(pairs, ({ title }) => title).values()].map((its) => its.reduce((sum, { change }) => sum + change, 0));
  let state = 117;
  const draw = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const sums = Array.from({ length: 5000 }, () => byTitle.reduce((sum) => sum + byTitle[Math.floor(draw() * byTitle.length)]!, 0)).sort((a, b) => a - b);
  const all = byTitle.reduce((sum, change) => sum + change, 0);
  console.log(`together: ${all} wrong answers of ${pairs.length} (95%: ${sums[125]} to ${sums[4874]})`);
  writeFileSync(join(out, 'tuned.json'), JSON.stringify(Object.fromEntries(tuned), null, 2));
}

if (args.limit) {
  try {
    await tune();
  } catch (error) {
    if (!(error instanceof LimitError)) throw error;
    console.error(error.message);
    process.exitCode = 2;
  }
  console.log(`${usd(total())} of ${usd(limit)} spent or booked`);
}

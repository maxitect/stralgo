// The stored judgements against labelled titles (SPEC §9.1). It calls no API.
//   tsx --env-file=.env scripts/score-categories.ts ids   --labels <file> [--whole <file>] [--categories a,b] > ids.txt
//   tsx --env-file=.env scripts/score-categories.ts score --labels <file> [--whole <file>] --out <folder> [--verdicts <file>]
// `ids` lists the titles to judge, for `pnpm job categories --titles ids.txt`, all or those of some of today's
// categories (`survival` stands for the two it was split into). `score` prints precision and recall,
// names every miss, and writes the pairs on which label and model differ to <folder>/disputed.jsonl, with both answers.
// `--verdicts` holds the disputed pairs judged again, one JSON object a line ({ imdb_id, category, belongs }, `null` for
// "cannot say"), and gives the second set of figures.
// Labels: { imdb_id, concept, verdict } a line. Whole titles, judged for every concept: { imdb_id, concepts }.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { disputed, type Label, labelsForToday, meanOverCategories, type Named, namedForLabels, score, scoreByCategory } from '../src/backtest/categories.js';
import { closeDb, FIRST_HOUSEHOLD, householdDb, type HouseholdDb } from '../src/db/index.js';
import { readFacts, readJudged } from '../src/db/categories.js';
import { titleCategories, titleJudgements } from '../src/db/schema/index.js';
import { conceptNames, concepts, listed } from '../src/engine/concepts.js';
import { definitions } from '../src/sources/category-definitions.js';

const { positionals, values: args } = parseArgs({
  allowPositionals: true,
  options: {
    labels: { type: 'string' },
    whole: { type: 'string' },
    categories: { type: 'string' },
    out: { type: 'string' },
    verdicts: { type: 'string' },
  },
});
function need(name: keyof typeof args): string {
  const value = args[name];
  if (!value) throw new Error(`--${name} is missing`);
  return value;
}
const lines = <T>(file: string, schema: z.ZodType<T>) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => schema.parse(JSON.parse(line)));

const known = new Set(listed.map(({ slug }) => slug));
const genres = new Set(concepts.slice(0, concepts.findIndex(({ slug }) => slug === 'politics')).map(({ slug }) => slug));
const themes = new Set(concepts.map(({ slug }) => slug).filter((slug) => !genres.has(slug)));

const pairs = () =>
  lines(
    need('labels'),
    z.object({ imdb_id: z.string(), concept: z.string(), verdict: z.enum(['about it', 'occurs in it', 'wrong', 'do not know']) }),
  )
    .filter(({ verdict }) => verdict !== 'do not know')
    .map(({ imdb_id: titleId, concept: category, verdict }): Label => ({ titleId, category, about: verdict === 'about it' }));

/** A whole title was judged for every genre and theme, though not for the universes. */
const whole = () =>
  args.whole
    ? lines(args.whole, z.object({ imdb_id: z.string(), concepts: z.array(z.string()) })).flatMap(({ imdb_id: titleId, concepts: about }) => {
        const named = labelsForToday(about.map((category) => ({ titleId, category, about: true })), known);
        const belongs = new Set(named.map(({ category }) => category));
        const all = concepts.map(({ slug }) => slug).filter((slug) => slug !== 'disasters' && slug !== 'survival-stories');
        return [...all, 'survival'].map((category): Label => ({ titleId, category, about: belongs.has(category) }));
      })
    : [];

function ids() {
  const only = args.categories?.split(',');
  // A label that says nothing of today's list is not worth a judgement
  const wanted = labelsForToday(pairs(), known).filter(({ category }) => !only || only.includes(category)).map(({ titleId }) => titleId);
  console.log([...new Set([...wanted, ...(only ? [] : whole().map(({ titleId }) => titleId))])].join('\n'));
}

const percent = (value: number) => (Number.isNaN(value) ? '-' : `${(100 * value).toFixed(1)}%`);
const shown = ({ hits, total, share, low, high }: ReturnType<typeof score>['precision']) =>
  `${percent(share)} (${percent(low)} to ${percent(high)}; ${hits}/${total})`;

function table(title: string, labels: readonly Label[], named: Named) {
  console.log(`\n${title}`);
  for (const [part, has] of [
    ['genres', (slug: string) => genres.has(slug)],
    ['themes', (slug: string) => themes.has(slug) || slug === 'survival'],
    ['universes', (slug: string) => !genres.has(slug) && !themes.has(slug) && slug !== 'survival'],
  ] as const) {
    const some = labels.filter(({ category }) => has(category));
    if (!some.length) continue;
    const { precision, recall } = score(some, named);
    const means = meanOverCategories(some, named);
    console.log(`${part}: belong ${shown(precision)}, found ${shown(recall)}; means over categories ${percent(means.precision)}, ${percent(means.recall)}`);
  }
  const sizes = Map.groupBy(labels.filter(({ titleId }) => named.has(titleId)), ({ category }) => category);
  for (const [category, { precision, recall }] of scoreByCategory(labels, named)) {
    const count = sizes.get(category)?.length ?? 0;
    if (count >= 20 && (precision.share < 0.8 || recall.share < 0.8)) {
      console.log(`UNDER 80%: ${category}, ${count} labels: belong ${shown(precision)}, found ${shown(recall)}`);
    }
  }
}

async function report(db: HouseholdDb) {
  const { covers, named: rows } = await readJudged(db, [...known]);
  const byTitle = Map.groupBy(rows, ({ titleId }) => titleId);
  const judged = await db.select({ titleId: titleJudgements.titleId }).from(titleJudgements);
  const named = namedForLabels(
    new Map(judged.map(({ titleId }) => [titleId, new Set((byTitle.get(titleId) ?? []).map(({ category }) => category))])),
  );
  const labels = labelsForToday(pairs(), known);
  const wholes = whole();
  const titleIds = [...new Set([...labels, ...wholes].map(({ titleId }) => titleId))];
  console.log(`${titleIds.length} labelled titles, ${titleIds.filter((id) => covers.has(id)).length} of them judged`);
  table('Labels as they stand, pairs', labels, named);
  if (wholes.length) table('Labels as they stand, whole titles', wholes, named);

  const differ = [...new Map([...disputed(labels, named), ...disputed(wholes, named)].map((one) => [`${one.titleId} ${one.category}`, one])).values()].sort(
    (a, b) => a.category.localeCompare(b.category) || a.titleId.localeCompare(b.titleId),
  );
  const facts = await readFacts([...new Set(differ.map(({ titleId }) => titleId))]);
  const reasons = new Map((await db.select().from(titleCategories)).map((one) => [`${one.titleId} ${one.category}`, one.reason]));
  const answer = (belongs: boolean) => (belongs ? 'belongs' : 'does not belong');
  const file = differ.map(({ titleId, category, about }) => {
    const { name, year, type, overview } = facts.get(titleId)!;
    const reason = reasons.get(`${titleId} ${category}`) ?? null;
    return { imdb_id: titleId, name, year, type, overview, category, category_name: conceptNames.get(category) ?? 'Disasters or Survival', definition: definitions[category] ?? null, label: answer(about), model: answer(!about), model_reason: reason };
  });
  mkdirSync(need('out'), { recursive: true });
  writeFileSync(join(need('out'), 'disputed.jsonl'), file.map((one) => `${JSON.stringify(one)}\n`).join(''));
  console.log(`\nEvery miss, ${file.length} (also in disputed.jsonl):`);
  for (const one of file) console.log(`${one.category}: ${one.name} (${one.year ?? '-'}) ${one.model === 'belongs' ? 'is in, the label says no' : 'is missing'}`);

  if (!args.verdicts) return;
  const again = new Map(
    lines(args.verdicts, z.object({ imdb_id: z.string(), category: z.string(), belongs: z.boolean().nullable() })).map((one) => [`${one.imdb_id} ${one.category}`, one.belongs]),
  );
  const settled = (all: readonly Label[]) =>
    all.flatMap((one) => {
      const said = again.get(`${one.titleId} ${one.category}`);
      return said === undefined ? [one] : said === null ? [] : [{ ...one, about: said }];
    });
  table('Disputed labels judged again, pairs', settled(labels), named);
  if (wholes.length) table('Disputed labels judged again, whole titles', settled(wholes), named);
  console.log('\nStill a miss:');
  for (const { titleId, category, about } of disputed(settled([...labels, ...wholes]), named)) {
    console.log(`${category}: ${facts.get(titleId)!.name} ${about ? 'is missing' : 'is in'}`);
  }
}

const commands: Record<string, () => unknown> = { ids, score: () => report(householdDb(FIRST_HOUSEHOLD)) };
try {
  const command = commands[positionals[0] ?? ''];
  if (!command) throw new Error('Which command? ids or score');
  await command();
} finally {
  await closeDb();
}

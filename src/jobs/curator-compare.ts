import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import { loadSettings } from '../db/settings.js';
import { dayIn } from '../day.js';
import { readTraces } from '../db/curator-traces.js';
import { FIRST_HOUSEHOLD, type HouseholdDb } from '../db/index.js';
import { titles } from '../db/schema/index.js';
import { params } from '../engine/params.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import { claudeAgent, type CuratorAgent, mostUsd, versionOf } from '../sources/anthropic.js';
import { type CuratorCall, readCalls } from '../sources/curator-call.js';
import { checkReplies, correctionFor, countedOf, tmdb } from './curator-check.js';
import { repliesOf } from './curator-ingest.js';
import { runRounds } from './curator.js';
import { costOf, score, type Scored, scoreLines } from './curator-score.js';

const usage =
  'Usage: curator-compare --prompt <file> --prompt <file> --limit <USD> --out <private directory> [--runs 3] [--brief <file>]…';

const argsSchema = z.object({
  prompt: z.tuple([z.string(), z.string()]),
  brief: z.array(z.string()).default([]),
  runs: z.coerce.number().int().min(1).max(20).default(3),
  limit: z.coerce.number().positive(),
  out: z.string().min(1),
});

export function parseCompareArgs(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      prompt: { type: 'string', multiple: true },
      brief: { type: 'string', multiple: true },
      runs: { type: 'string' },
      limit: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const parsed = argsSchema.safeParse(values);
  if (!parsed.success) throw new Error(usage);
  return parsed.data;
}

const usd = (amount: number) => `$${amount.toFixed(2)}`;

/** What the score needs of a trial, asked of the database and TMDB and written nowhere. */
async function judge(db: HouseholdDb, calls: readonly CuratorCall[], client: typeof tmdb, now: Date): Promise<Scored> {
  const day = dayIn((await loadSettings(db)).timezone, now);
  const searches = calls.flatMap((call) => call.searches).filter(({ error }) => error === null).length;
  try {
    const { checked } = await checkReplies(db, repliesOf(calls), client, now);
    const ids = checked.flatMap(({ found }) => (found ? [found.imdbId] : []));
    const held = new Set(
      (await db.select({ imdbId: titles.imdbId }).from(titles).where(inArray(titles.imdbId, ids))).map(({ imdbId }) => imdbId),
    );
    const picks = checked.map(({ pick, found, outcome, dates, against }) => ({
      outcome,
      against: against ?? false,
      type: pick.type,
      releaseDate: dates?.releaseDate ?? null,
      homeReleaseDate: dates?.homeReleaseDate ?? null,
      known: found !== undefined && held.has(found.imdbId),
    }));
    // As the ingest would have it
    const failed = countedOf(checked).length < params.curator_min_picks;
    return { picks, searches, day, failed };
  } catch (error) {
    console.warn(`curator-compare: a run cannot be scored: ${errorMessage(error)}`);
    return { picks: [], searches, day, failed: true };
  }
}

/** The API behind a prompt. */
const apiAgent = (prompt: string): CuratorAgent => {
  const { ANTHROPIC_API_KEY: apiKey, TMDB_API_KEY } = envSchema.pick({ ANTHROPIC_API_KEY: true, TMDB_API_KEY: true }).parse(process.env);
  if (!TMDB_API_KEY) throw new Error('TMDB_API_KEY is not set: the picks of a run could not be scored');
  return claudeAgent({ apiKey, prompt });
};

/**
 * Runs two prompts on the same briefs through the Claude API, in turn and several times each, and prints the score of
 * both (SPEC §9.6). It writes no row. Each run is booked at the most it can cost before it starts, and none starts that
 * could pass the limit. The calls are kept in `out`, one file a run: started again on the same day, it pays for none twice.
 */
export async function curatorCompare(
  db: HouseholdDb,
  { prompt: paths, brief: briefPaths, runs, limit, out }: ReturnType<typeof parseCompareArgs>,
  agentFor = apiAgent,
  client = tmdb,
  now = () => new Date(),
): Promise<void> {
  // Its own limit is not the household's
  if (db.household !== FIRST_HOUSEHOLD) throw new Error('curator-compare runs for the first household alone: it is not under the monthly limit of another');
  const prompts = paths.map((path) => {
    const text = readFileSync(path, 'utf8');
    return { path, version: versionOf(text), agent: agentFor(text), judged: [] as Scored[], costs: [] as { costUsd: number | null }[] };
  });
  if (prompts[0]!.version === prompts[1]!.version) throw new Error('The two prompts are the same');
  const briefs = briefPaths.map((path) => readFileSync(path, 'utf8'));
  if (!briefs.length) {
    const [latest] = await readTraces(db, { limit: 1 });
    if (!latest) throw new Error(`No trace holds a brief: give one. ${usage}`);
    briefs.push(latest.brief);
  }
  mkdirSync(out, { recursive: true, mode: 0o700 });

  const { timezone } = await loadSettings(db);
  const trials = Array.from({ length: runs }, (_, index) => index + 1).flatMap((run) =>
    briefs.flatMap((brief) =>
      prompts.map((prompt) => {
        // The web of another day is another trial
        const name = `${dayIn(timezone, now())}-${prompt.version}-${versionOf(brief)}-${run}`;
        return { prompt, brief, name, file: join(out, `${name}.jsonl`) };
      }),
    ),
  );
  const toPay = trials.filter(({ file }) => !existsSync(file));
  const most = toPay.reduce((total, { brief }) => total + mostUsd(brief), 0);
  console.log(
    `${trials.length} runs, ${trials.length - toPay.length} of them kept from before. ` +
      `Highest cost of the rest: ${usd(most)}. Limit: ${usd(limit)}, and no run starts that could pass it.`,
  );

  let spent = 0;
  let made = 0;
  let stopped = false;
  for (const { prompt, brief, name, file } of trials) {
    let calls = existsSync(file) ? readCalls(readFileSync(file, 'utf8')) : undefined;
    if (!calls) {
      // Those kept from before are still scored
      if (stopped) continue;
      if (spent + mostUsd(brief) > limit) {
        console.log(`Stopped at the limit: ${usd(spent)} spent, and the next run could cost ${usd(mostUsd(brief))}. ${toPay.length - made} runs not made.`);
        stopped = true;
        continue;
      }
      const keep = (path: string, all: readonly CuratorCall[]) =>
        writeFileSync(path, `${all.map((call) => JSON.stringify(call)).join('\n')}\n`, { mode: 0o600 });
      const partial = join(out, `${name}.partial`);
      calls = await runRounds(prompt.agent, brief, async (first) => {
        // Paid for, whatever comes next
        keep(partial, [first]);
        return correctionFor(db, first, client, now());
      });
      made += 1;
      // A call that was cut off may have cost all it could
      const cost = costOf(calls) ?? mostUsd(brief);
      spent += cost;
      // A failed run is made again the next time
      if (calls[0]!.error) keep(partial, calls);
      else {
        keep(file, calls);
        rmSync(partial, { force: true });
      }
      console.log(`run ${made}: prompt ${prompt.version}, ${calls.length} round${calls.length === 1 ? '' : 's'}, ${usd(cost)}${calls[0]!.error ? `, failed: ${calls[0]!.error}` : ''}`);
    }
    prompt.judged.push(await judge(db, calls, client, now()));
    prompt.costs.push(...calls);
  }

  for (const { path, version, judged, costs } of prompts) {
    const cost = costOf(costs);
    console.log(['', `${path} (${version})`, ...scoreLines(score(judged)), `cost: ${cost === null ? 'unknown in part' : usd(cost)}`].join('\n'));
  }
  console.log(`\nSpent in this comparison: ${usd(spent)}`);
}

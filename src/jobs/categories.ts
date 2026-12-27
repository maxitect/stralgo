import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { configSchema } from '../config.js';
import { loadSettings } from '../db/settings.js';
import {
  type Call,
  catalogueRunStarted,
  categoriesOfVersion,
  closeCall,
  correctionsByName,
  endRun,
  knownBatchIds,
  latestRun,
  leftOpenRuns,
  meanCostUsd,
  openCall,
  openCalls,
  openRun,
  readCallTitles,
  readFacts,
  readJudged,
  readJudgements,
  readRun,
  readStates,
  type Run,
  runChanges,
  runProgress,
  setBatchId,
  spent,
  startRun,
  type State,
  unfinishedRuns,
  versionId,
} from '../db/categories.js';
import { getDb } from '../db/index.js';
import { requestJob } from '../db/job-requests.js';
import { poolMeans } from '../db/pool-means.js';
import { categoryVerdict } from '../db/schema/index.js';
import { readConceptTags, readListedTitles } from '../db/tastes.js';
import { categoryChanges, categoryTitles, disagreements, expectedOfNamed, imdbTitles } from '../engine/categories.js';
import { listed } from '../engine/concepts.js';
import { params } from '../engine/params.js';
import { weightedRating } from '../engine/score.js';
import { conceptTitles } from '../engine/tastes.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import { categoriesHash, categoriesInput, categoriesPrompt, categoriesReplyFormat, readNamed } from '../sources/categories.js';
import { type Answer, type CategoryClient, categoryClient, categoryModel, effort, mostUsd, RefusedError } from '../sources/category-api.js';
import { definitions } from '../sources/category-definitions.js';
import { type HostAsk, readHostWork } from '../sources/host-call.js';
import { isImdbId } from './library-row.js';

/** What the scheduler is asked to run after the job itself: it looks at the batch, and at titles that have come in. */
export const NEXT_JOB = 'categories-next';
const slugs = listed.map(({ slug }) => slug);
const log = (text: string) => console.log(`categories: ${text}`);
const usd = (amount: number) => `$${amount.toFixed(2)}`;
const minutes = (count: number) => count * 60_000;

export const usage = 'Usage: categories [--all | --titles <file> | --status | --export | --import <file>]';
export const parseCategoryArgs = (args: string[]) =>
  z
    .union(
      [
        z.tuple([]).transform(() => ({ command: 'daily' as const })),
        z.tuple([z.enum(['--all', '--status', '--export'])]).transform(([flag]) => ({ command: flag.slice(2) as 'all' | 'status' | 'export' })),
        z.tuple([z.enum(['--titles', '--import']), z.string().min(1)]).transform(([flag, file]) => ({
          command: flag.slice(2) as 'titles' | 'import',
          file,
        })),
      ],
      { error: usage },
    )
    .parse(args);

/** Whether the jobs may pay for judgements, or the server's script makes them (SPEC §8.3). */
export function categoriesState(config: Pick<z.infer<typeof configSchema>, 'categories'>): 'on' | 'off' | 'no key' | 'host' {
  if (!config.categories.enabled) return 'off';
  if (config.categories.runtime === 'host') return 'host';
  return apiKey() ? 'on' : 'no key';
}

/** Whether the API has titles still, or goes on with a run over the catalogue that began before the host was chosen. */
export const apiUnderWay = async () => (await awaitsBatch()) || (await openRun('all')) !== undefined;

const apiKey = () => envSchema.pick({ ANTHROPIC_API_KEY: true }).parse(process.env).ANTHROPIC_API_KEY;

/**
 * Asks for the titles that have come in to be judged, before the next rebuild. Nothing while it is switched off, or the
 * server's script comes for them.
 */
export async function judgeSoon() {
  const { enabled, runtime } = (await loadSettings()).categories;
  if (enabled && runtime !== 'host') await requestJob(NEXT_JOB);
}

type Options = { client?: CategoryClient; now?: Date };
type Settings = z.infer<typeof configSchema>['categories'];
type Group = Pick<State, 'titleId' | 'inputHash'>[];

const currentVersion = () => versionId(categoriesHash, definitions);

/** Whether some row could hold the title: by its rating (SPEC §6.1), or because someone chose it. */
const reaches = (means: Awaited<ReturnType<typeof poolMeans>>) => (state: State) =>
  state.chosen ||
  (state.averageRating !== null &&
    state.voteCount !== null &&
    state.voteCount >= params.min_votes &&
    weightedRating(state.averageRating, state.voteCount, means[state.type]!, state.type) >= params.quality_floor);

const changedSince = (state: State) => state.judged?.inputHash !== state.inputHash;

/** Can be asked about now. One TMDB was not asked about yet has nothing to be judged by. */
const askable = (state: State) => !state.open && state.enrichedAt !== null && state.failures < params.category_max_attempts;

/** The titles in requests. One whose answer could not be used goes alone, so that it spoils no other's again. */
function inRequests(states: readonly State[]): Group[] {
  const first = states.filter((state) => !state.failures);
  const size = params.category_titles_per_request;
  return [
    ...Array.from({ length: Math.ceil(first.length / size) }, (_, i) => first.slice(i * size, (i + 1) * size)),
    ...states.filter((state) => state.failures).map((state) => [state]),
  ];
}

/** The catalogue by the rules and by IMDb's genres, read once in a job. */
function rulesOnce() {
  let read: Promise<Record<'byRules' | 'byImdb', ReturnType<typeof imdbTitles>>> | undefined;
  return () =>
    (read ??= readConceptTags(listed).then((tags) => ({ byRules: conceptTitles(listed, tags), byImdb: imdbTitles(tags.imdbGenres) })));
}
type Rules = ReturnType<typeof rulesOnce>;

type Judgements = Parameters<typeof closeCall>[1]['judged'] & {};

/** Closes a call, and records what its judgements bring into a category and take out of it. */
async function settle(
  call: Call,
  run: Run,
  { cost, outcomes, judged }: { cost: number; outcomes: Map<string, 'judged' | 'failed' | 'unanswered'>; judged: Judgements },
  rules: Rules,
  now: Date,
) {
  let changes: ReturnType<typeof categoryChanges> = [];
  if (judged.size) {
    const { byRules, byImdb } = await rules();
    const among = (members: typeof byRules) =>
      new Map([...members].map(([slug, ids]) => [slug, new Set([...judged.keys()].filter((id) => ids.has(id)))]));
    const [ruled, given] = [among(byRules), among(byImdb)];
    const was = await readJudged(slugs);
    const covers = new Set(await categoriesOfVersion(run.versionId));
    const is = {
      corrections: was.corrections,
      covers: new Map([...judged.keys()].map((titleId) => [titleId, covers])),
      named: [...judged].flatMap(([titleId, named]) => named.map((one) => ({ titleId, ...one }))),
    };
    changes = categoryChanges(categoryTitles(ruled, given, was), categoryTitles(ruled, given, is), judged.keys());
  }
  await closeCall(call, { costUsd: cost, outcomes, judged, changes, now });
}

/** Closes a call that brought nothing. `failed` counts as a try, so that what may have been paid for has an end. */
async function giveUp(call: Call, cost: number, outcome: 'failed' | 'unanswered', rules: Rules, now: Date) {
  const rows = await readCallTitles(call.id);
  const outcomes = new Map(rows.map(({ titleId }) => [titleId, outcome]));
  await settle(call, await readRun(call.runId), { cost, outcomes, judged: new Map() }, rules, now);
}

/** Stores the answers to a call. A request without one is as if it was never sent. */
async function store(call: Call, answers: ReadonlyMap<number, Answer>, rules: Rules, now: Date) {
  const run = await readRun(call.runId);
  const outcomes = new Map<string, 'judged' | 'failed' | 'unanswered'>();
  const judged = new Map<string, NonNullable<ReturnType<Judgements['get']>>>();
  let cost = 0;
  for (const [request, rows] of Map.groupBy(await readCallTitles(call.id), (row) => row.request)) {
    const answer = answers.get(request);
    cost += answer?.usd ?? 0;
    for (const { titleId, number } of rows) {
      const named = answer?.named?.get(number);
      // Every title is of some genre at least, so one put in none was not judged: the rules must not give way to it
      const about = named?.some(({ verdict }) => verdict === 'about') ? named : undefined;
      if (about) judged.set(titleId, about);
      outcomes.set(titleId, about ? 'judged' : !answer || answer.unanswered ? 'unanswered' : 'failed');
    }
  }
  await settle(call, run, { cost, outcomes, judged }, rules, now);
  return judged.size;
}

/** Ends a run, and says what it changed: by category, and by name where it goes against a named case or a person. */
async function finish(run: Run, now: Date) {
  await endRun(run.id, now);
  const { judged, failed, paid } = await runProgress(run.id);
  log(`run ${run.id} is over: ${judged} titles judged, ${failed} answers of no use, ${usd(paid)}`);
  const members = await readListedTitles(listed);
  const large = (await runChanges(run.id)).filter(({ category, joined, left }) => {
    const before = (members.get(category)?.size ?? 0) - joined + left;
    return joined + left >= params.category_warn_min_titles && joined + left > before * params.category_warn_share;
  });
  if (large.length) {
    const shown = large.map(({ category, joined, left }) => `${category} +${joined} -${left}`).join(', ');
    console.warn(`categories: changed by more than a fifth: ${shown}`);
  }
  const wrong = disagreements(await readJudged(slugs), [...expectedOfNamed, ...(await correctionsByName())]);
  for (const line of wrong) console.warn(`categories: against a named case or a correction: ${line}`);
}

type Work = { settings: Settings; timezone: string; client: () => CategoryClient; rules: Rules; now: Date };

const limitsOf = ({ maxPerRunUsd, maxPerMonthUsd }: Settings) => ({ perRun: maxPerRunUsd, perMonth: maxPerMonthUsd });

/** What was asked in a call, which is all that its replies may name. */
async function askedIn(call: Call) {
  const requests = Map.groupBy(await readCallTitles(call.id), (row) => row.request);
  return {
    categories: await categoriesOfVersion((await readRun(call.runId)).versionId),
    sizes: Array.from({ length: requests.size }, (_, i) => requests.get(i)?.length ?? 0),
  };
}

/** The batch of a call whose reply was lost on the way, found by the names of its requests. `wait`: too early to say. */
async function lostBatch(call: Call, client: CategoryClient, now: Date): Promise<string | 'wait' | undefined> {
  const known = await knownBatchIds();
  // The clocks of the two may differ. A day, since what is looked for too late is paid for twice
  const since = new Date(call.openedAt.getTime() - minutes(1440));
  const unknown = (await client.since(since)).filter(({ id }) => !known.has(id));
  const asked = await askedIn(call);
  for (const { id, ended } of unknown) if (ended && (await client.results(id, call.key, asked))) return id;
  const early = now.getTime() - call.openedAt.getTime() < minutes(params.category_poll_minutes);
  return early || unknown.some(({ ended }) => !ended) ? 'wait' : undefined;
}

/** Takes in every batch that has ended. */
async function collect({ client, rules, now }: Work): Promise<number> {
  let judged = 0;
  for (const call of await openCalls()) {
    if (!call.batched) {
      // Its process died with it: it may have been paid for, so what was booked stays booked
      await giveUp(call, call.reservedUsd, 'failed', rules, now);
      continue;
    }
    let batchId = call.batchId;
    if (!batchId) {
      const found = await lostBatch(call, client(), now);
      if (found === 'wait') continue;
      if (!found) {
        log(`call ${call.id} never reached the API, its titles wait for the next one`);
        await giveUp(call, 0, 'unanswered', rules, now);
        continue;
      }
      batchId = found;
      await setBatchId(call.id, batchId);
    }
    try {
      if (!(await client().ended(batchId))) {
        log(`a batch is on its way since ${call.openedAt.toISOString()}`);
        continue;
      }
      const answers = await client().results(batchId, call.key, await askedIn(call));
      if (!answers) throw new Error(`Batch of call ${call.id} holds the answers of something else`);
      const count = await store(call, answers, rules, now);
      log(`a batch came back: ${count} titles judged`);
      judged += count;
      // Whatever stopped it all would stop the next one too
      if (!count) await finish(await readRun(call.runId), now);
    } catch (error) {
      if (!(error instanceof RefusedError && error.gone)) throw error;
      // Also what a key of another workspace is told. It was paid for, so only a person sends its titles again
      await giveUp(call, call.reservedUsd, 'unanswered', rules, now);
      await finish(await readRun(call.runId), now);
      throw new Error(`The API knows no batch of call ${call.id} (was the key changed?). "categories --all" pays for its titles again`, { cause: error });
    }
  }
  const open = new Set((await openCalls()).map((call) => call.runId));
  for (const run of await leftOpenRuns()) if (!open.has(run.id)) await finish(run, now);
  return judged;
}

/** Hands over as many of the run's titles as fit in one batch and in the limits, or ends the run when none is left. */
async function handOver(run: Run, wanted: (state: State) => boolean, { settings, timezone, client, now }: Work) {
  const version = await currentVersion();
  if (run.versionId !== version) {
    log('the definitions have changed since the run started: start another');
    return finish(run, now);
  }
  const states = (await readStates(version))
    .filter((state) => wanted(state) && askable(state) && (changedSince(state) || state.judged?.versionId !== version))
    .sort((a, b) => Number(b.chosen) - Number(a.chosen) || (b.voteCount ?? 0) - (a.voteCount ?? 0) || a.titleId.localeCompare(b.titleId));
  if (!states.length) return finish(run, now);

  const limits = limitsOf(settings);
  const so = await spent(run.id, timezone, now);
  const room = Math.min(limits.perRun - so.run, limits.perMonth - so.month);
  const groups = inRequests(states).slice(0, params.category_batch_requests);
  const facts = await readFacts(groups.flat().map(({ titleId }) => titleId));
  const requests: Group[] = [];
  let most = 0;
  for (const group of groups) {
    const cost = mostUsd(group.map(({ titleId }) => facts.get(titleId)!), true);
    if (most + cost > room) break;
    most += cost;
    requests.push(group);
  }
  const call = requests.length
    ? await openCall({ runId: run.id, batched: true, reservedUsd: most }, requests, limits, timezone, now)
    : undefined;
  if (!call) {
    log(`stopped at a limit (${usd(so.run)} in this run, ${usd(so.month)} this month): ${states.length} titles wait`);
    return finish(run, now);
  }
  try {
    const batchId = await client().send(call.key, requests.map((group) => group.map(({ titleId }) => facts.get(titleId)!)));
    await setBatchId(call.id, batchId);
  } catch (error) {
    // Without a refusal the batch may have been made: it is looked for the next time
    if (error instanceof RefusedError) {
      await giveUp(call, 0, 'unanswered', rulesOnce(), now);
      if (!error.passing) await finish(run, now);
    }
    throw error;
  }
  const sent = requests.flat().length;
  log(`${sent} of ${states.length} titles handed over in one batch, at most ${usd(most)}. It takes up to a day`);
}

const RETRY_MS = [5_000, 15_000];

/** The titles that a day's run takes: what has come in or changed since the run over the catalogue. */
async function newTitles(now: Date, say: typeof log) {
  const version = await currentVersion();
  const reached = (await readStates(version)).filter(reaches(await poolMeans()));
  const old = reached.filter((state) => state.judged && state.judged.versionId !== version).length;
  if (old) say(`${old} titles were judged by earlier definitions: "categories --all" judges them again`);

  const waiting = reached.filter((state) => askable(state) && changedSince(state));
  const catalogue = await openRun('all');
  const since =
    catalogue?.startedAt ??
    (waiting.length > params.category_new_per_run ? new Date(now.getTime() - minutes(params.category_new_days * 1440)) : undefined);
  const fresh = waiting
    .filter((state) => !since || (state.firstSeenAt !== null && state.firstSeenAt >= since))
    .sort((a, b) => (b.firstSeenAt?.getTime() ?? 0) - (a.firstSeenAt?.getTime() ?? 0) || a.titleId.localeCompare(b.titleId))
    .slice(0, params.category_new_per_run);
  if (!catalogue && waiting.length > fresh.length) say(`${waiting.length - fresh.length} titles wait for "categories --all" or another day`);
  return { version, fresh };
}

/** Judges what has come in or changed, at once and not in a batch, within the job's time and the limits. */
async function judgeNew({ settings, timezone, client, rules, now }: Work, retryMs: readonly number[]): Promise<number> {
  if (!(await catalogueRunStarted())) {
    log('no run over the catalogue yet, so nothing is sent: start it with "categories --all"');
    return 0;
  }
  if (await openRun('new')) {
    log('Claude Code on the server has not brought its titles back yet, so nothing is sent');
    return 0;
  }
  const { version, fresh } = await newTitles(now, log);
  if (!fresh.length) return 0;

  const run = await startRun({ kind: 'new', versionId: version, model: categoryModel, startedAt: now });
  const facts = await readFacts(fresh.map(({ titleId }) => titleId));
  const queue = inRequests(fresh).values();
  const deadline = Date.now() + minutes(params.category_new_minutes);
  const late = () => Date.now() > deadline;
  let judged = 0;
  let stopped: { error?: unknown } | undefined;

  const ask = async (group: Group) => {
    const about = group.map(({ titleId }) => facts.get(titleId)!);
    const reservedUsd = mostUsd(about, false);
    const call = await openCall({ runId: run.id, batched: false, reservedUsd }, [group], limitsOf(settings), timezone, now);
    if (!call) {
      log('stopped at a limit, the rest waits');
      stopped ??= {};
      return;
    }
    for (let attempt = 0; ; attempt++) {
      try {
        judged += await store(call, new Map([[0, await client().ask(about, slugs)]]), rules, now);
        return;
      } catch (error) {
        const refused = error instanceof RefusedError;
        const wait = retryMs[attempt];
        if (refused && error.passing && wait !== undefined && !late()) {
          await sleep(wait);
          continue;
        }
        // The connection went after the request did: it may have been paid for
        await giveUp(call, refused ? 0 : reservedUsd, refused ? 'unanswered' : 'failed', rules, now);
        stopped ??= { error };
        return;
      }
    }
  };
  await Promise.all(
    Array.from({ length: params.category_new_at_once }, async () => {
      for (const group of queue) {
        if (stopped || late()) return;
        await ask(group);
      }
    }),
  );
  await finish(run, now);
  if (stopped?.error) throw stopped.error;
  return judged;
}

/** Waits for the lock of `locked`: for what is brought back, which would be lost otherwise. */
const lockedInTurn = <T>(run: () => Promise<T>) =>
  getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('stralgo.categories'))`);
    return run();
  });

/** One at a time over all processes: a second one would pay for the same titles. */
const locked = <T>(run: () => Promise<T>) =>
  // The lock lasts as long as this transaction, which writes nothing itself
  getDb().transaction(async (tx) => {
    const { rows } = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext('stralgo.categories')) as locked`);
    return rows[0]?.locked ? { done: await run() } : undefined;
  });

/** Gives up what the server's script never brought back, as if it was never asked. */
async function releaseHost(now: Date) {
  const before = now.getTime() - minutes(params.host_answer_hours * 60);
  for (const call of await openCalls(true)) {
    if (call.openedAt.getTime() <= before) await giveUp(call, 0, 'unanswered', rulesOnce(), now);
  }
  await endHostRuns((run) => endRun(run.id, now));
}

async function endHostRuns(end: (run: Run) => Promise<unknown>) {
  const open = new Set((await openCalls(true)).map((call) => call.runId));
  for (const run of await leftOpenRuns(true)) if (!open.has(run.id)) await end(run);
}

/**
 * The day's new titles for the server's script: the requests the API would get, booked in the same way at no cost
 * (SPEC §10.4). Nothing before the run over the catalogue, which stays with the API, nor while the API has titles.
 */
export async function askHost(now = new Date()): Promise<HostAsk[]> {
  // The job's standard output is what the script reads
  const say = (text: string) => console.error(`categories: ${text}`);
  const given = await locked(async () => {
    await releaseHost(now);
    if (!(await catalogueRunStarted())) return say('no run over the catalogue yet, so nothing is given out');
    if ((await unfinishedRuns()).length) return say('a run is under way, so nothing is given out');
    const { version, fresh } = await newTitles(now, say);
    if (!fresh.length) return;
    const run = await startRun({ kind: 'new', versionId: version, model: categoryModel, provider: 'host', startedAt: now });
    const facts = await readFacts(fresh.map(({ titleId }) => titleId));
    const asks: HostAsk[] = [];
    for (const group of inRequests(fresh)) {
      // On the plan of its own account, so no limit in dollars applies: `category_new_per_run` titles a day does
      const call = await openCall({ runId: run.id, batched: false, reservedUsd: 0 }, [group], { perRun: 0, perMonth: Infinity }, 'UTC', now);
      asks.push({
        id: call!.key,
        model: categoryModel,
        effort,
        system: categoriesPrompt,
        schema: categoriesReplyFormat.schema,
        input: categoriesInput(group.map(({ titleId }) => facts.get(titleId)!)),
        seconds: params.category_host_minutes * 60,
      });
    }
    return asks;
  });
  return given?.done ?? [];
}

/** Takes in what the server's script brought back, through the checks a reply of the API passes. */
export async function takeFromHost(input: string, now = new Date()) {
  const work = readHostWork(input);
  return lockedInTurn(async () => {
    const calls = new Map((await openCalls(true)).map((call) => [call.key, call]));
    const rules = rulesOnce();
    const failures: string[] = [];
    let judged = 0;
    for (const { ask, answer } of work) {
      const call = calls.get(ask.id);
      if (!call) {
        failures.push('A request is not open any more');
        continue;
      }
      if (!answer || answer.error) {
        await giveUp(call, 0, 'unanswered', rules, now);
        failures.push(answer?.error ?? 'Claude Code gave no answer');
        continue;
      }
      const { categories: asked, sizes } = await askedIn(call);
      try {
        judged += await store(call, new Map([[0, hostAnswer(answer.reply, asked, sizes[0]!)]]), rules, now);
      } catch (error) {
        // The other answers are not lost with it
        log(`an answer could not be stored: ${errorMessage(error)}`);
        await giveUp(call, 0, 'failed', rules, now);
      }
    }
    await endHostRuns((run) => finish(run, now));
    if (failures.length) throw new Error(`${failures.length} of ${work.length} requests came back empty: ${[...new Set(failures)].join('; ')}`);
    return { rowsWritten: judged };
  });
}

function hostAnswer(reply: string, asked: readonly string[], size: number): Answer {
  try {
    return { usd: 0, named: readNamed(reply, asked, size) };
  } catch {
    return { usd: 0 };
  }
}

type Order = { command: 'daily' | 'next' | 'all' } | { command: 'titles'; titleIds: string[] };

/**
 * Judges titles (SPEC §8.3, §10.4). Every order first takes in what batches have brought. `all` starts a run over the
 * catalogue or goes on with it, `titles` one over the titles given, `next` goes on with an open run, and `daily` and
 * `next` judge what has come in. While it is switched off nothing is sent, and what was paid for is still taken in.
 * While the server's script is chosen, a run over the catalogue that began before goes on, and no other work is done.
 */
export async function categories(
  order: Order,
  { client, now = new Date(), retryMs = RETRY_MS }: Options & { retryMs?: readonly number[] } = {},
) {
  const { timezone, categories: settings } = await loadSettings();
  const hosted = settings.enabled && settings.runtime === 'host';
  if (hosted && (order.command === 'titles' || (order.command === 'all' && !(await openRun('all'))))) {
    throw new Error('A run over the catalogue or a list stays with the Claude API: choose it for the categories under "AI features" first');
  }
  let made = client;
  const work: Work = {
    settings,
    timezone,
    client: () => (made ??= categoryClient({ apiKey: apiKey() })),
    rules: rulesOnce(),
    now,
  };
  const failures: unknown[] = [];
  const attempt = <T>(step: () => Promise<T>) =>
    step().catch((error: unknown) => {
      failures.push(error);
      return undefined;
    });

  // Asked for in the database and before anything is done, so that a process that dies forgets nothing
  const nextLook = () => requestJob(NEXT_JOB, '', new Date(now.getTime() + minutes(params.category_poll_minutes)));
  const underWay = async () => (await openCalls()).length > 0 || (settings.enabled && (await openRun('all')) !== undefined);
  if ((settings.enabled && (order.command === 'all' || order.command === 'titles')) || (await underWay())) await nextLook();

  const result = await locked(async () => {
    await releaseHost(now);
    let judged = (await attempt(() => collect(work))) ?? 0;
    if (!settings.enabled) {
      const run = await openRun('all');
      if (run && !(await openCalls()).length) await finish(run, now);
      return judged;
    }
    // What stopped the look at a batch would stop a request too, or have it paid for and lost
    if (failures.length) return judged;
    const begin = async (kind: 'all' | 'listed') =>
      (await openRun(kind)) ?? startRun({ kind, versionId: await currentVersion(), model: categoryModel, startedAt: now });
    const busy = async (run: Run) => (await openCalls()).some((call) => call.runId === run.id);
    if (order.command === 'titles') {
      if (await openRun('listed')) throw new Error('Titles from a list are being judged already');
      const wanted = new Set(order.titleIds);
      await attempt(async () => handOver(await begin('listed'), (state) => wanted.has(state.titleId), work));
      return judged;
    }
    const run = order.command === 'all' ? await begin('all') : order.command === 'next' ? await openRun('all') : undefined;
    if (run && !(await busy(run))) {
      const can = reaches(await poolMeans());
      const sent = await attempt(async () => handOver(run, can, work).then(() => true));
      // What stopped the batch would stop these too, or have them asked about at the full price
      if (!sent) return judged;
    }
    if (order.command !== 'all' && !hosted) judged += (await attempt(() => judgeNew(work, retryMs))) ?? 0;
    return judged;
  });

  if (!result || (await underWay())) await nextLook();
  if (!result && order.command !== 'next') throw new Error('Titles are being judged already');
  if (failures.length) throw new Error(failures.map(errorMessage).join('; '));
  return { rowsWritten: result?.done ?? 0 };
}

/** Whether there is a batch to take in, which costs nothing also once the feature is off. */
export const awaitsBatch = async () => (await openCalls()).length > 0;

export const readTitleList = async (file: string) =>
  z.array(z.string().refine(isImdbId, { error: 'must be an IMDb id' })).min(1).parse((await readFile(file, 'utf8')).split(/\s+/).filter(Boolean));

/** What is judged, what waits and what it costs. It sends nothing. */
export async function categoriesStatus(now = new Date()) {
  const config = await loadSettings();
  const { timezone, categories: settings } = config;
  const version = await currentVersion();
  const states = (await readStates(version)).filter(reaches(await poolMeans()));
  const waiting = states.filter((state) => !state.judged || state.judged.versionId !== version || changedSince(state));
  const askableNow = waiting.filter(askable);
  const facts = await readFacts(askableNow.map(({ titleId }) => titleId));
  const most = inRequests(askableNow).reduce((sum, group) => sum + mostUsd(group.map(({ titleId }) => facts.get(titleId)!), true), 0);
  const { month } = await spent(0, timezone, now);
  // Before the first batch: what the pilot measured (SPEC §11, D25)
  const mean = (await meanCostUsd()) ?? 0.0026;
  log({ on: 'switched on', off: 'switched off', 'no key': 'ANTHROPIC_API_KEY is not set', host: 'run by Claude Code on the server' }[categoriesState(config)]);
  log(`${states.length} titles can reach a row: ${states.length - waiting.length} judged, ${waiting.length} not yet`);
  log(`a run over those would cost about ${usd(askableNow.length * mean)}, at most ${usd(most)}`);
  log(`this month ${usd(month)} of ${usd(settings.maxPerMonthUsd)}, a run may cost ${usd(settings.maxPerRunUsd)}`);
  // A small run that is over must not hide a large one that is not
  const open = await unfinishedRuns();
  const latest = await latestRun();
  const runs = latest && !open.some(({ id }) => id === latest.id) ? [...open, latest] : open;
  for (const run of runs) {
    const { judged, failed, waiting: sent, paid, lastCall } = await runProgress(run.id);
    const { run: booked } = await spent(run.id, timezone, now);
    log(
      `run ${run.id} (${run.kind}) started ${run.startedAt.toISOString()}, ${run.finishedAt ? `over ${run.finishedAt.toISOString()}` : 'under way'}: ` +
        `${judged} titles judged, ${failed} answers of no use, ${usd(paid)} paid` +
        (sent ? `; ${sent} titles with ${run.provider === 'host' ? 'Claude Code' : 'the API'} since ${lastCall!.toISOString()}, at most ${usd(booked - paid)}` : ''),
    );
  }
}

// Public catalogue facts, but beside the other files that go between databases
const directory = '.private/labels';
const lineSchema = z.strictObject({
  imdb_id: z.string().refine(isImdbId, { error: 'must be an IMDb id' }),
  input: z.string().regex(/^[0-9a-f]{64}$/),
  definitions: z.string(),
  model: z.string().min(1),
  categories: z.array(z.strictObject({ category: z.enum(slugs), verdict: z.enum(categoryVerdict.enumValues), reason: z.string().nullable() })),
});

/** Writes the judgements under today's definitions, so that another database need not pay for them. */
export async function exportCategories() {
  const found = await readJudgements(await currentVersion());
  const lines = found.map(({ titleId, inputHash, model, categories: named }) =>
    JSON.stringify({ imdb_id: titleId, input: inputHash, definitions: categoriesHash, model, categories: named } satisfies z.infer<typeof lineSchema>),
  );
  await mkdir(directory, { recursive: true });
  const path = join(directory, `categories-${new Date().toISOString().replaceAll(':', '-')}.jsonl`);
  await writeFile(path, `${lines.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
  log(`${lines.length} judgements written to ${path}`);
}

/** Loads an exported file. A title judged here already, or that has changed since, is left out. */
export async function importCategories(file: string, now = new Date()) {
  const lines = (await readFile(file, 'utf8')).split('\n').filter(Boolean).map((line, index) => {
    const parsed = lineSchema.safeParse(JSON.parse(line));
    if (!parsed.success) throw new Error(`Invalid line ${index + 1}:\n${z.prettifyError(parsed.error)}`);
    if (parsed.data.definitions !== categoriesHash) throw new Error(`Line ${index + 1} was judged by other definitions`);
    return parsed.data;
  });
  const done = await locked(async () => {
    const version = await currentVersion();
    const states = new Map((await readStates(version)).map((state) => [state.titleId, state]));
    const usable = new Map(
      lines
        .filter(({ imdb_id: id, input }) => {
          const state = states.get(id);
          return state && !state.open && state.inputHash === input && (changedSince(state) || state.judged?.versionId !== version);
        })
        .map((line) => [line.imdb_id, line]),
    );
    for (const [model, some] of Map.groupBy(usable.values(), (line) => line.model)) {
      const run = await startRun({ kind: 'import', versionId: version, model, startedAt: now });
      const group = some.map((line) => ({ titleId: line.imdb_id, inputHash: line.input }));
      // Paid for in the other database
      const call = await openCall({ runId: run.id, batched: false, reservedUsd: 0 }, [group], { perRun: 0, perMonth: Infinity }, 'UTC', now);
      const judged = new Map(some.map((line) => [line.imdb_id, line.categories]));
      const outcomes = new Map(some.map((line) => [line.imdb_id, 'judged' as const]));
      await settle(call!, run, { cost: 0, outcomes, judged }, rulesOnce(), now);
      await finish(run, now);
    }
    log(`${lines.length} judgements read, ${usable.size} stored, the others were known, have changed or are not in this database`);
  });
  if (!done) throw new Error('Titles are being judged already');
}

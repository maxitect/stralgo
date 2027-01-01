import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { configSchema } from '../config.js';
import { localDate } from '../day.js';
import { readDismissals } from '../db/dismissals.js';
import { bookCost, settleCost } from '../db/costs.js';
import { changedAnswers, finishAttempt, latestAttempt, openAttempt, startAttempt } from '../db/dossier-refresh.js';
import { addDossierVersion, dossierSubjects, readDossiers } from '../db/dossiers.js';
import type { HouseholdDb } from '../db/index.js';
import { HOST_REFRESH, requestJob, takeRequests, waitingRequests } from '../db/job-requests.js';
import { activeViewers } from '../db/labels.js';
import { dayTaken, loadSettings } from '../db/settings.js';
import { readTitleCards } from '../db/opinions.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { readViewerConceptTastes, readViewerPersonTastes } from '../db/tastes.js';
import { people } from '../db/schema/index.js';
import { tasteAbout } from '../engine/concepts.js';
import { params } from '../engine/params.js';
import { loadEnv } from '../env.js';
import { errorMessage } from '../error-message.js';
import { type DossierAgent, dossierAgent, dossierRequest, mostRefreshUsd, refreshUsd, type Tokens } from '../sources/anthropic.js';
import { type HostAsk, readHostWork } from '../sources/host-call.js';
import { checkDossierReply } from './dossier-check.js';
import { composeDossierInput, type DossierData, sides } from './dossier-input.js';

const JOB = 'dossier-refresh';
/** How the shared dossier is named to the job. No viewer can have this slug. */
const SHARED = 'us';

export const parseRefreshArgs = (args: string[]): string | undefined =>
  z.union([z.tuple([]), z.tuple([z.string().min(1)])], { error: `Usage: ${JOB} [viewer|${SHARED}]` }).parse(args)[0];

async function loadData(db: HouseholdDb): Promise<DossierData> {
  const profiles = await loadProfileInputs(db);
  const names = new Map((await db.select().from(people)).map(({ id, name }) => [id, name]));
  const tastes: DossierData['tastes'][number][] = [];
  for (const { id: viewerId } of profiles.viewers) {
    for (const { personId, answer } of await readViewerPersonTastes(db, viewerId)) {
      tastes.push({ viewerId, answer, name: names.get(personId)!, about: 'people' });
    }
    for (const { concept, answer, name } of await readViewerConceptTastes(db, viewerId)) {
      tastes.push({ viewerId, answer, name, about: tasteAbout(concept) });
    }
  }
  const dismissedForUs = new Set((await readDismissals(db)).map(({ titleId }) => titleId));
  const titleIds = [...new Set([...profiles.titles.map(({ titleId }) => titleId), ...dismissedForUs])];
  // A dismissed title with no answer and no watch is in no profile
  const known = new Set(profiles.titles.map(({ titleId }) => titleId));
  const extra = titleIds.filter((titleId) => !known.has(titleId));
  return {
    profiles: {
      ...profiles,
      titles: [
        ...profiles.titles,
        ...extra.map((titleId) => ({ titleId, item: undefined, snapshots: [], episodes: [], audience: undefined, seen: [], opinions: [], vector: undefined })),
      ],
    },
    // No correction is sent to a model by itself (SPEC §8.3)
    cards: await readTitleCards(db, titleIds, { asTmdb: true }),
    tastes,
    dismissedForUs,
    versions: await readDossiers(db),
  };
}

// How long an ended call may take to say what it used
const ABORT_GRACE_MS = 1000;

/** Ends the call even for an agent that ignores the signal. */
async function withTimeout<Result>(run: (signal: AbortSignal) => Promise<Result>, ms: number): Promise<Result> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Error(`The reply took more than ${ms / 60_000} minutes`);
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      timer = setTimeout(() => reject(late), ABORT_GRACE_MS);
    }, ms);
  });
  try {
    return await Promise.race([run(controller.signal), timedOut]);
  } catch (error) {
    throw controller.signal.aborted ? late : error;
  } finally {
    clearTimeout(timer);
  }
}

type Options = { agent?: DossierAgent; now?: Date; timeoutMs?: number };

/** How this run counts days, in the zone that holds as it starts. */
async function clock(db: HouseholdDb) {
  const { timezone } = await loadSettings(db);
  return { timezone, taken: await dayTaken(db, timezone) };
}
type Clock = Awaited<ReturnType<typeof clock>>;

/** The dossiers there are, each with the name the job knows it by, and the viewers whose answers it rests on. */
async function subjectsOf(db: HouseholdDb) {
  const viewers = await activeViewers(db);
  return dossierSubjects(viewers).map(({ viewerId, slug }) => ({
    viewerId,
    key: viewerId === null ? SHARED : slug,
    answeredBy: viewerId === null ? viewers.map(({ id }) => id) : [viewerId],
  }));
}
type Subject = Awaited<ReturnType<typeof subjectsOf>>[number];

/** Why nothing is sent for the subject now, or nothing. `asked`: a person asked for it, whatever has changed. */
async function unwanted(db: HouseholdDb, { viewerId, answeredBy }: Subject, asked: boolean, now: Date, { taken }: Clock): Promise<string | undefined> {
  const last = await latestAttempt(db, viewerId);
  if (last && taken(last.startedAt, now)) return 'already asked today, nothing is sent';
  if (asked) return undefined;
  const changed = await changedAnswers(db, answeredBy, viewerId);
  if (changed >= params.dossier_refresh_min_changes) return undefined;
  return `${changed} answers changed, fewer than ${params.dossier_refresh_min_changes}, nothing is sent`;
}

/** What the model reads for a subject, and the version its reply would follow. */
async function inputFor(db: HouseholdDb, viewerId: Subject['viewerId'], now: Date, { timezone }: Clock) {
  const data = await loadData(db);
  const base = data.versions.find((version) => version.viewerId === viewerId)?.version ?? 0;
  return { base, ...composeDossierInput(data, viewerId, localDate(timezone, now)) };
}

type Titles = Parameters<typeof checkDossierReply>[1];

/** Checks a reply and saves it as the next version, whoever ran the model. */
async function save(db: HouseholdDb, text: string, viewerId: Subject['viewerId'], { base, titles }: { base: number; titles: Titles }) {
  const { body, note } = checkDossierReply(text, titles);
  const version = await addDossierVersion(db, { viewerId, body, note, source: 'refresh', base });
  if (!version) throw new Error('The dossier was edited while the job ran, so the edit stands');
  return `version ${version} saved, ${body.length} characters`;
}

/**
 * Rewrites dossiers from all the answers, one call each (SPEC §7.4). With no argument, those whose answers have changed
 * enough since their latest version. With one, that subject whatever has changed. A subject is paid for once a day.
 * The registry calls it only while the refresh is on.
 */
async function refresh(db: HouseholdDb, only: string | undefined, { agent, now = new Date(), timeoutMs = params.dossier_refresh_timeout_minutes * 60_000 }: Options) {
  const subjects = await subjectsOf(db);
  const asked = only === undefined ? subjects : subjects.filter(({ key }) => key === only);
  if (!asked.length) throw new Error('No such dossier');

  const failures: string[] = [];
  let written = 0;
  let leftOut = false;
  let call = agent;
  const time = await clock(db);
  for (const subject of asked) {
    const { viewerId, key } = subject;
    const log = (text: string) => console.log(`${JOB}: ${key}: ${text}`);
    const why = await unwanted(db, subject, only !== undefined, now, time);
    if (why) {
      log(why);
      continue;
    }

    const used: Tokens = { input: 0, output: 0 };
    let failure: string | undefined;
    try {
      const input = await inputFor(db, viewerId, now, time);
      call ??= dossierAgent({ apiKey: loadEnv().ANTHROPIC_API_KEY });
      const booked = await bookCost(db, { feature: 'dossier_refresh', mostUsd: mostRefreshUsd() }, time.timezone, now);
      if (booked === undefined) {
        leftOut = true;
        log('the month’s limit has no room for it, nothing is sent');
        continue;
      }
      const attempt = await startAttempt(db, viewerId, now);
      const started = Date.now();
      try {
        const text = await withTimeout((signal) => call!(input.markdown, signal, used), timeoutMs);
        const saved = await save(db, text, viewerId, input);
        written += 1;
        log(saved);
      } catch (error) {
        failure = errorMessage(error);
        throw error;
      } finally {
        const seconds = Math.round((Date.now() - started) / 1000);
        log(`${input.markdown.length} characters sent, ${used.input} input tokens, ${used.output} output tokens, ${seconds} s`);
        await settleCost(db, booked, used.usd === undefined ? refreshUsd(used) : used.usd);
        await finishAttempt(db, attempt, { error: failure ?? null, inputTokens: used.input, outputTokens: used.output });
      }
    } catch (error) {
      failures.push(`${key}: ${errorMessage(error)}`);
      log(`not saved: ${errorMessage(error)}`);
    }
  }
  if (failures.length) throw new Error(failures.join('; '));
  return { rowsRead: asked.length, rowsWritten: written, rowsSkipped: asked.length - written, leftOut };
}

/** One refresh at a time, across processes: a second one must not pay for the same dossier. */
const locked = <Result>(db: HouseholdDb, run: () => Promise<Result>) =>
  // The lock lasts as long as this transaction, which writes nothing itself
  db.transaction(async (tx) => {
    const { rows } = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext(${`stralgo.dossier-refresh.${db.household}`})) as locked`);
    if (!rows[0]?.locked) throw new Error('Another dossier refresh is running');
    return run();
  });

export const dossierRefresh = (db: HouseholdDb, only?: string, options: Options = {}) => locked(db, () => refresh(db, only, options));

const keptSchema = z.object({ base: z.int(), titles: z.array(z.tuple([z.string(), z.object({ label: z.string(), name: z.string(), side: z.enum(sides) })])) });

/**
 * The dossiers for the server's script to have rewritten: those a page asked for, and with `round` those the weekly run
 * would take. Each counts as the day's attempt from here on.
 */
export const askHost = (db: HouseholdDb, round: boolean, now = new Date()): Promise<HostAsk[]> =>
  locked(db, async () => {
    const requested = new Set((await takeRequests(db, HOST_REFRESH)).map(({ argument }) => argument));
    const asks: HostAsk[] = [];
    const time = await clock(db);
    for (const subject of await subjectsOf(db)) {
      const { viewerId, key } = subject;
      if (!round && !requested.has(key)) continue;
      const why = await unwanted(db, subject, requested.has(key), now, time);
      if (why) {
        // The job's standard output is what the script reads
        console.error(`${JOB}: ${key}: ${why}`);
        continue;
      }
      try {
        const { base, markdown, titles } = await inputFor(db, viewerId, now, time);
        asks.push({
          id: String(await startAttempt(db, viewerId, now, 'host')),
          ...dossierRequest(),
          input: markdown,
          seconds: params.dossier_refresh_timeout_minutes * 60,
          keep: { base, titles: [...titles] } satisfies z.infer<typeof keptSchema>,
        });
      } catch (error) {
        console.error(`${JOB}: ${key}: not asked for: ${errorMessage(error)}`);
      }
    }
    return asks;
  });

/** Saves what the server's script brought back, through the checks a reply of the API passes. In turn, so that no answer counts twice. */
export const takeFromHost = (db: HouseholdDb, input: string) =>
  db.transaction(async (tx) => {
    // A lock of its own: a refresh under way may take minutes, and `base` already keeps the two apart
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stralgo.dossier-refresh:take.${db.household}`}))`);
    return take(db, input);
  });

async function take(db: HouseholdDb, input: string) {
  const work = readHostWork(input);
  const failures: string[] = [];
  for (const { ask, answer } of work) {
    const attempt = await openAttempt(db, Number(ask.id));
    if (attempt?.provider !== 'host') {
      failures.push('A request is not open any more');
      continue;
    }
    let failure: string | null = null;
    try {
      if (!answer || answer.error) throw new Error(answer?.error ?? 'Claude Code gave no answer');
      const { base, titles } = keptSchema.parse(ask.keep);
      console.log(`${JOB}: ${await save(db, answer.reply, attempt.viewerId, { base, titles: new Map(titles) })}`);
    } catch (error) {
      failure = errorMessage(error);
      failures.push(failure);
    }
    await finishAttempt(db, attempt.id, { error: failure, inputTokens: answer?.inputTokens ?? 0, outputTokens: answer?.outputTokens ?? 0 });
  }
  if (failures.length) throw new Error(failures.join('; '));
  return { rowsRead: work.length, rowsWritten: work.length };
}

/** Asks for one dossier to be refreshed now, by whoever is chosen for it. */
export async function requestRefresh(db: HouseholdDb, viewerSlug: string, { runtime }: Pick<z.infer<typeof configSchema>['dossierRefresh'], 'runtime'>) {
  await requestJob(db, runtime === 'host' ? HOST_REFRESH : JOB, viewerSlug || SHARED);
}

/** Drops the refreshes that wait, once another provider is chosen or none: a choice starts no run (SPEC §8.3). */
export async function dropRequests(db: HouseholdDb) {
  for (const name of [JOB, HOST_REFRESH]) await takeRequests(db, name);
}

/** What the page says of one dossier's refresh. */
export async function refreshStatus(db: HouseholdDb, viewer: { viewerId: number | null; slug: string }) {
  const key = viewer.slug || SHARED;
  const requests = [...(await waitingRequests(db, JOB)), ...(await waitingRequests(db, HOST_REFRESH))];
  return {
    waiting: requests.some(({ argument }) => argument === key),
    last: await latestAttempt(db, viewer.viewerId),
  };
}

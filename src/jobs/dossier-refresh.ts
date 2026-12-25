import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { loadConfig } from '../config.js';
import { dayIn } from '../day.js';
import { readDismissals } from '../db/dismissals.js';
import { changedAnswers, finishAttempt, latestAttempt, startAttempt } from '../db/dossier-refresh.js';
import { addDossierVersion, dossierSubjects, readDossiers } from '../db/dossiers.js';
import { getDb } from '../db/index.js';
import { requestJob, waitingRequests } from '../db/job-requests.js';
import { activeViewers } from '../db/labels.js';
import { readTitleCards } from '../db/opinions.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { readViewerConceptTastes, readViewerPersonTastes } from '../db/tastes.js';
import { people } from '../db/schema/index.js';
import { conceptNames } from '../engine/concepts.js';
import { params } from '../engine/params.js';
import { loadEnv } from '../env.js';
import { errorMessage } from '../error-message.js';
import { type DossierAgent, dossierAgent } from '../sources/anthropic.js';
import { checkDossierReply } from './dossier-check.js';
import { composeDossierInput, type DossierData } from './dossier-input.js';

const JOB = 'dossier-refresh';
/** How the shared dossier is named to the job. No viewer can have this slug. */
const SHARED = 'us';

export const parseRefreshArgs = (args: string[]): string | undefined =>
  z.union([z.tuple([]), z.tuple([z.string().min(1)])], { error: `Usage: ${JOB} [viewer|${SHARED}]` }).parse(args)[0];

async function loadData(): Promise<DossierData> {
  const profiles = await loadProfileInputs();
  const names = new Map((await getDb().select().from(people)).map(({ id, name }) => [id, name]));
  const tastes: DossierData['tastes'][number][] = [];
  for (const { id: viewerId } of profiles.viewers) {
    for (const { personId, answer } of await readViewerPersonTastes(viewerId)) {
      tastes.push({ viewerId, answer, name: names.get(personId)!, about: 'people' });
    }
    for (const { concept, answer } of await readViewerConceptTastes(viewerId)) {
      // A concept that has left the list is named no more
      const name = conceptNames.get(concept);
      if (name) tastes.push({ viewerId, answer, name, about: 'genres and themes' });
    }
  }
  const dismissedForUs = new Set((await readDismissals()).map(({ titleId }) => titleId));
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
    cards: await readTitleCards(titleIds),
    tastes,
    dismissedForUs,
    versions: await readDossiers(),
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

/**
 * Rewrites dossiers from all the answers, one call each (SPEC §7.4). With no argument, those whose answers have changed
 * enough since their latest version. With one, that subject whatever has changed. A subject is paid for once a day.
 * The registry calls it only while the refresh is on.
 */
async function refresh(only: string | undefined, { agent, now = new Date(), timeoutMs = params.dossier_refresh_timeout_minutes * 60_000 }: Options) {
  const { timezone } = loadConfig();
  const viewers = await activeViewers();
  const subjects = dossierSubjects(viewers).map((one) => ({ ...one, key: one.viewerId === null ? SHARED : one.slug }));
  const asked = only === undefined ? subjects : subjects.filter(({ key }) => key === only);
  if (!asked.length) throw new Error('No such dossier');

  const day = (date: Date) => dayIn(timezone, date);
  const failures: string[] = [];
  let written = 0;
  let call = agent;
  for (const { viewerId, key } of asked) {
    const log = (text: string) => console.log(`${JOB}: ${key}: ${text}`);
    const last = await latestAttempt(viewerId);
    if (last && day(last.startedAt) === day(now)) {
      log('already asked today, nothing is sent');
      continue;
    }
    if (only === undefined) {
      const changed = await changedAnswers(viewerId === null ? viewers.map(({ id }) => id) : [viewerId], viewerId);
      if (changed < params.dossier_refresh_min_changes) {
        log(`${changed} answers changed, fewer than ${params.dossier_refresh_min_changes}, nothing is sent`);
        continue;
      }
    }

    const used = { input: 0, output: 0 };
    let failure: string | undefined;
    try {
      const data = await loadData();
      const base = data.versions.find((version) => version.viewerId === viewerId)?.version ?? 0;
      const input = composeDossierInput(data, viewerId, new Date(day(now)));
      call ??= dossierAgent({ apiKey: loadEnv().ANTHROPIC_API_KEY });
      const attempt = await startAttempt(viewerId, now);
      const started = Date.now();
      try {
        const text = await withTimeout((signal) => call!(input.markdown, signal, used), timeoutMs);
        const { body, note } = checkDossierReply(text, input.titles);
        const version = await addDossierVersion({ viewerId, body, note, source: 'refresh', base });
        if (!version) throw new Error('The dossier was edited while the job ran, so the edit stands');
        written += 1;
        log(`version ${version} saved, ${body.length} characters`);
      } catch (error) {
        failure = errorMessage(error);
        throw error;
      } finally {
        const seconds = Math.round((Date.now() - started) / 1000);
        log(`${input.markdown.length} characters sent, ${used.input} input tokens, ${used.output} output tokens, ${seconds} s`);
        await finishAttempt(attempt, { error: failure ?? null, inputTokens: used.input, outputTokens: used.output });
      }
    } catch (error) {
      failures.push(`${key}: ${errorMessage(error)}`);
      log(`not saved: ${errorMessage(error)}`);
    }
  }
  if (failures.length) throw new Error(failures.join('; '));
  return { rowsRead: asked.length, rowsWritten: written, rowsSkipped: asked.length - written };
}

/** One refresh at a time, across processes: a second one must not pay for the same dossier. */
export function dossierRefresh(only?: string, options: Options = {}) {
  // The lock lasts as long as this transaction, which writes nothing itself
  return getDb().transaction(async (tx) => {
    const { rows } = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext('stralgo.dossier-refresh')) as locked`);
    if (!rows[0]?.locked) throw new Error('Another dossier refresh is running');
    return refresh(only, options);
  });
}

/** Asks the scheduler to refresh one dossier now. */
export const requestRefresh = (viewerSlug: string) => requestJob(JOB, viewerSlug || SHARED);

/** What the page says of one dossier's refresh. */
export async function refreshStatus(viewer: { viewerId: number | null; slug: string }) {
  const key = viewer.slug || SHARED;
  return {
    waiting: (await waitingRequests(JOB)).some(({ argument }) => argument === key),
    last: await latestAttempt(viewer.viewerId),
  };
}

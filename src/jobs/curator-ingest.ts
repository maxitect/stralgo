import { desc, eq, inArray, isNull, sql, TransactionRollbackError } from 'drizzle-orm';
import { loadSettings } from '../db/settings.js';
import { saveTrace } from '../db/curator-traces.js';
import { addDossierVersion, lockDossier } from '../db/dossiers.js';
import { getDb, type HouseholdDb } from '../db/index.js';
import {
  curatorPicks,
  curatorPickSources,
  curatorRuns,
  tasteDossiers,
  titles,
  titleSources,
  viewers,
} from '../db/schema/index.js';
import { params } from '../engine/params.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import { extractJson } from '../sources/agent-output.js';
import { type CuratorCall, readCalls } from '../sources/curator-call.js';
import { type Checked, checkReplies, countedOf, datesOf, isNewPick, tmdb } from './curator-check.js';
import { refreshState } from './dossier-state.js';
import { embedDocuments } from '../sources/embeddings.js';
import { pendingDocuments, saveVectors } from './embed.js';
import { fetchDetails, isHttpStatus, writeDetails } from './enrich.js';

// The most of standard input that is read
export const MAX_INPUT_CHARS = 1_000_000;

type Clients = { tmdb: typeof tmdb; embed: typeof embedDocuments };

const againstNever = (checked: readonly Checked[]) => checked.filter(({ against }) => against).length;

/** An outage must not read as bad picks, so the reason names the requests that failed. */
function requireEnoughPicks(checked: Checked[]) {
  const failed = checked.flatMap(({ requestFailed }, index) => (requestFailed ? [index + 1] : []));
  const valid = countedOf(checked).length;
  if (valid < params.curator_min_picks) {
    const against = againstNever(checked);
    const apart = against ? `, without ${against} that the shared row cannot hold` : '';
    const requests = failed.length ? `; TMDB requests failed for picks ${failed.join(', ')}` : '';
    throw new Error(`${valid} valid picks, fewer than curator_min_picks (${params.curator_min_picks})${apart}${requests}`);
  }
}

/** The details of each valid title that is new or never enriched. A title without them cannot be added. */
async function fetchMissing(
  checked: Checked[],
  access: Awaited<ReturnType<typeof checkReplies>>['access'],
) {
  const ids = checked.flatMap(({ found, outcome }) => (outcome === 'valid' ? [found!.imdbId] : []));
  const held = await getDb()
    .select({ imdbId: titles.imdbId, enrichedAt: titles.enrichedAt })
    .from(titles)
    .where(inArray(titles.imdbId, ids));
  const enriched = new Set(held.flatMap((title) => (title.enrichedAt ? [title.imdbId] : [])));

  const details = new Map<string, Awaited<ReturnType<typeof fetchDetails>>>();
  for (const [index, entry] of checked.entries()) {
    const { found, pick, outcome } = entry;
    if (outcome !== 'valid' || enriched.has(found!.imdbId)) continue;
    try {
      const fetched = entry.details ?? (await fetchDetails(pick.type, found!.tmdbId, access.api, access.request, access.firstRegions));
      details.set(found!.imdbId, fetched);
      checked[index] = { ...entry, dates: datesOf(fetched, access) };
    } catch (error) {
      if (isHttpStatus(error, 401)) throw error;
      console.warn(`curator-ingest: pick ${index + 1} has no details: ${errorMessage(error)}`);
      checked[index] = { pick, viewerId: entry.viewerId, outcome: 'unresolved', requestFailed: true };
    }
  }
  return details;
}

type Run = Pick<typeof curatorRuns.$inferInsert, 'startedAt' | 'finishedAt' | 'raw' | 'status' | 'failureReason'>;

/** Writes a run that has ended, with its picks and their sources. */
async function record(tx: HouseholdDb, run: Run, checked: Checked[]) {
  const ids = checked.flatMap(({ found }) => (found ? [found.imdbId] : []));
  const held = new Set(
    (await tx.select({ imdbId: titles.imdbId }).from(titles).where(inArray(titles.imdbId, ids))).map(
      (title) => title.imdbId,
    ),
  );
  const [{ id: runId } = { id: 0 }] = await tx.insert(curatorRuns).values(run).returning({ id: curatorRuns.id });
  if (!checked.length) return runId;
  await tx.insert(curatorPicks).values(
    checked.map(({ pick: { title, year, type, reason }, viewerId, found, outcome, forOther }, index) => ({
      runId,
      position: index + 1,
      title,
      year,
      type,
      viewerId,
      reason,
      titleId: found && held.has(found.imdbId) ? found.imdbId : null,
      outcome,
      forOther,
    })),
  );
  const sources = checked.flatMap(({ pick }, index) =>
    [...new Set(pick.sources)].map((url) => ({ runId, position: index + 1, url })),
  );
  if (sources.length) await tx.insert(curatorPickSources).values(sources);
  return runId;
}

/**
 * Saves each revision as a new version of a dossier the household already has (SPEC §7.4). Returns why each of the
 * others was left out.
 */
async function reviseDossiers(
  tx: HouseholdDb,
  updates: NonNullable<Awaited<ReturnType<typeof checkReplies>>['updates']>,
  runId: number,
  lastSucceeded: Date | undefined,
) {
  const viewerIds = new Map((await tx.select().from(viewers)).map(({ slug, id }) => [slug, id]));
  const skipped: string[] = [];
  for (const { subject, body, note } of updates) {
    const viewerId = subject === 'us' ? null : viewerIds.get(subject)!;
    // Before the read, so that a hand edit cannot land between it and the write
    await lockDossier(tx, viewerId);
    const [current] = await tx
      .select()
      .from(tasteDossiers)
      .where(viewerId === null ? isNull(tasteDossiers.viewerId) : eq(tasteDossiers.viewerId, viewerId))
      .orderBy(desc(tasteDossiers.version))
      .limit(1);
    if (!current) skipped.push('a subject with no dossier');
    // The household's own words stand until a run has read them
    else if (current.source === 'manual' && (!lastSucceeded || current.createdAt > lastSucceeded)) {
      skipped.push('a dossier edited by hand since the last successful run');
    } else if (current.body === body) skipped.push('a dossier left as it was');
    else await addDossierVersion(tx, { viewerId, body, note, source: 'curator', curatorRunId: runId });
  }
  return skipped;
}

/** A job that adds titles takes the shared genres and people in another order. Postgres then stops one of the two. */
async function retryDeadlock<T>(db: HouseholdDb, work: (tx: HouseholdDb) => Promise<T>) {
  try {
    return await db.transaction(work);
  } catch (error) {
    if (!errorMessage(error).includes('deadlock detected')) throw error;
    return db.transaction(work);
  }
}

/**
 * Adds the valid titles to the catalogue with their details, source and vector, records the run and saves the dossier
 * revisions. One transaction, so that a failure leaves none of it (SPEC §7.2 step 5). The writes are first tried and
 * rolled back, so that none that depends on the input can fail after the embedding API was paid, and no row is locked
 * while it answers.
 */
async function store(
  db: HouseholdDb,
  run: () => Run,
  checked: Checked[],
  details: Awaited<ReturnType<typeof fetchMissing>>,
  updates: Awaited<ReturnType<typeof checkReplies>>['updates'],
  embed: typeof embedDocuments,
) {
  const valid = checked.filter((pick) => pick.outcome === 'valid');
  const ids = valid.map(({ found }) => found!.imdbId);
  const { GEMINI_API_KEY: apiKey } = envSchema.pick({ GEMINI_API_KEY: true }).parse(process.env);
  if (!apiKey) throw new Error('GEMINI_API_KEY is not set: the curator-ingest job needs it to embed picks');
  const [last] = await db
    .select({ finishedAt: curatorRuns.finishedAt })
    .from(curatorRuns)
    .where(eq(curatorRuns.status, 'succeeded'))
    .orderBy(desc(curatorRuns.startedAt), desc(curatorRuns.id))
    .limit(1);

  const refresh = refreshState(await loadSettings(db));
  const write = async (tx: HouseholdDb) => {
    for (const { pick, found } of valid) {
      const { imdbId, tmdbId, name, popularity } = found!;
      const fetched = details.get(imdbId);
      if (!fetched) continue;
      await tx.insert(titles).values({ imdbId, tmdbId, type: pick.type, name, popularity }).onConflictDoNothing();
      await writeDetails(tx, imdbId, pick.type, tmdbId, fetched);
    }
    await tx
      .insert(titleSources)
      .values(ids.map((titleId) => ({ titleId, source: 'curator' as const })))
      .onConflictDoNothing();
    const runId = await record(tx, run(), checked);
    // While the refresh is on, that job alone rewrites dossiers (SPEC §7.4)
    if (updates?.length && refresh === 'on') return { runId, skipped: ['the refresh job owns the dossiers'] };
    return { runId, skipped: await reviseDossiers(tx, updates ?? [], runId, last?.finishedAt) };
  };

  let pending: Awaited<ReturnType<typeof pendingDocuments>> = [];
  await retryDeadlock(db, async (tx) => {
    await write(tx);
    pending = await pendingDocuments(tx, ids);
    throw new TransactionRollbackError();
  }).catch((error: unknown) => {
    if (!(error instanceof TransactionRollbackError)) throw error;
  });
  const vectors = pending.length ? (await embed(pending.map(({ document }) => document), { apiKey })).vectors : [];
  const { runId, skipped } = await retryDeadlock(db, async (tx) => {
    const written = await write(tx);
    await saveVectors(tx, pending, vectors);
    return written;
  });
  for (const why of skipped) console.warn(`curator-ingest: a revision is left out: ${why}`);
  return runId;
}

/**
 * SPEC §7.2 steps 3 to 5: parses the curator's output, checks every pick and stores the survivors. A failed run is
 * recorded with its picks and their outcomes, changes nothing else, and throws. `ended` is told the run's id either way.
 */
async function ingest(db: HouseholdDb, replies: readonly string[], clients: Clients, now: Date, ended: (runId: number) => void) {
  const begun = performance.now();
  const input = replies.join('\n');
  // Postgres holds no NUL in a text
  const raw = input.slice(0, MAX_INPUT_CHARS).replaceAll('\0', '');
  const endedAs = (outcome: Pick<Run, 'status' | 'failureReason'>): Run => ({
    startedAt: now,
    finishedAt: new Date(now.getTime() + Math.ceil(performance.now() - begun)),
    raw,
    ...outcome,
  });
  let checked: Checked[] = [];
  let day = '';
  try {
    if (input.length > MAX_INPUT_CHARS) throw new Error(`The input is over ${MAX_INPUT_CHARS} characters`);
    const found = await checkReplies(db, replies, clients.tmdb, now);
    ({ checked, day } = found);
    requireEnoughPicks(checked);
    const details = await fetchMissing(checked, found.access);
    requireEnoughPicks(checked);
    ended(await store(db, () => endedAs({ status: 'succeeded' }), checked, details, found.updates, clients.embed));
  } catch (error) {
    const failed = endedAs({ status: 'failed', failureReason: errorMessage(error) || 'The run failed' });
    const save = (picks: Checked[]) => db.transaction((tx) => record(tx, failed, picks));
    await save(checked)
      // The run itself is worth more than its picks
      .catch(() => save([]))
      .then(ended)
      .catch((recordError: unknown) => console.error(`curator-ingest: cannot record the run: ${errorMessage(recordError)}`));
    throw error;
  }

  const counts = Object.entries(Object.groupBy(checked, (pick) => pick.outcome))
    .map(([outcome, picks]) => `${picks.length} ${outcome}`)
    .join(', ');
  const valid = checked.filter((pick) => pick.outcome === 'valid').length;
  const fresh = checked.filter((pick) => isNewPick(pick, day)).length;
  console.log(
    `curator-ingest: ${checked.length} picks, ${counts}. New at home within ${params.curator_new_days} days: ` +
      `${fresh} of ${valid} valid${fresh < valid * params.curator_new_share ? ', fewer than the share asked for' : ''}` +
      (againstNever(checked) ? `. ${againstNever(checked)} go against a viewer's never, and stand in no shared row` : ''),
  );
  return { rowsRead: checked.length, rowsWritten: valid, rowsSkipped: checked.length - valid };
}

/** The JSON of each round that has one. It throws when neither has, or when the first call failed. */
export function repliesOf(calls: readonly CuratorCall[]): string[] {
  if (calls[0]?.error) throw new Error(calls[0].error);
  let last: unknown;
  const replies = calls.flatMap(({ reply, error }) => {
    try {
      return error ? [] : [extractJson(reply)];
    } catch (unreadable) {
      last = unreadable;
      return [];
    }
  });
  if (!replies.length) throw last;
  return replies;
}

/**
 * Takes in the calls of a run, or another agent's bare JSON, and records the trace of the calls. One ingest at a time: two
 * would each take the picks the other has not yet written.
 */
export async function curatorIngest(
  db: HouseholdDb,
  input: string | readonly CuratorCall[],
  clients: Clients = { tmdb, embed: embedDocuments },
  now = new Date(),
) {
  const calls = typeof input !== 'string' ? input : input.length > MAX_INPUT_CHARS ? undefined : readCalls(input);
  let runId: number | undefined;
  try {
    // The lock lasts as long as this transaction, which writes nothing itself
    const counts = await db.transaction(async (tx) => {
      const { rows } = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext(${`stralgo.curator-ingest.${db.household}`})) as locked`);
      if (!rows[0]?.locked) throw new Error('Another curator-ingest is running');
      return ingest(db, calls ? repliesOf(calls) : [input as string], clients, now, (id) => (runId = id));
    });
    if (calls) await saveTrace(db, calls, { runId: runId! });
    return counts;
  } catch (error) {
    if (calls) await saveTrace(db, calls, runId === undefined ? { failureReason: errorMessage(error) } : { runId });
    throw error;
  }
}

/** The job of the host's script for a run whose agent failed: nothing is taken in, and its trace is kept. */
export async function curatorTraceFromStdin(db: HouseholdDb): Promise<void> {
  const calls = readCalls(await readInput(process.stdin));
  if (!calls) throw new Error('The input holds no call of the agent');
  await saveTrace(db, calls, { failureReason: calls.find(({ error }) => error)?.error ?? 'The run ended before its picks were taken in' });
}

/** The start of the stream, up to just past the most an ingest takes. */
export async function readInput(stream: NodeJS.ReadableStream, most = MAX_INPUT_CHARS) {
  let input = '';
  for await (const chunk of stream.setEncoding('utf8')) {
    input += chunk;
    if (input.length > most) break;
  }
  return input;
}

/** The job: the calls of the run, or another agent's JSON, on standard input. */
export const curatorIngestFromStdin = async (db: HouseholdDb) => curatorIngest(db, await readInput(process.stdin));

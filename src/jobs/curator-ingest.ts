import { and, desc, eq, inArray, isNull, sql, TransactionRollbackError } from 'drizzle-orm';
import type { z } from 'zod';
import { loadConfig } from '../config.js';
import { picksSince, turnedDownAnswers } from '../db/curator.js';
import { readDismissals } from '../db/dismissals.js';
import { addDossierVersion, lockDossier } from '../db/dossiers.js';
import { getDb } from '../db/index.js';
import {
  curatorPicks,
  curatorPickSources,
  curatorRuns,
  externalWatches,
  libraryItems,
  seriesEpisodes,
  tasteDossiers,
  titleOpinions,
  titles,
  titleSources,
  viewers,
} from '../db/schema/index.js';
import { engagement } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import { curatorOutputSchema } from '../sources/curator.js';
import { refreshState } from './dossier-state.js';
import { embedDocuments } from '../sources/embeddings.js';
import {
  fetchExternalIds,
  fetchMovie,
  fetchSeries,
  resolveTitle,
  searchMovies,
  searchSeries,
} from '../sources/tmdb.js';
import { pendingDocuments, saveVectors } from './embed.js';
import { fetchDetails, isHttpStatus, REQUEST_INTERVAL_MS, retrying, throttle, writeDetails } from './enrich.js';
import { isImdbId } from './library-row.js';

const DAY_MS = 86_400_000;
// The most of standard input that is read
export const MAX_INPUT_CHARS = 1_000_000;

const tmdb = { searchMovies, searchSeries, fetchExternalIds, fetchMovie, fetchSeries };
type Clients = { tmdb: typeof tmdb; embed: typeof embedDocuments };

type Output = z.infer<ReturnType<typeof curatorOutputSchema>>;
type CuratedPick = Output['picks'][number];
type Resolved = NonNullable<Awaited<ReturnType<typeof resolveTitle>>>;
type Checked = {
  pick: CuratedPick;
  viewerId: number | null;
  found?: Resolved;
  outcome: (typeof curatorPicks.$inferSelect)['outcome'];
};

/** The reason names where the output is wrong, never what it says: it goes to the logs and to `job_runs`. */
function parseOutput(input: string, schema: ReturnType<typeof curatorOutputSchema>): Output {
  let json: unknown;
  try {
    json = JSON.parse(input);
  } catch {
    throw new Error(input.trim() ? 'The input is not JSON' : 'The input is empty');
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => `${issue.path.join('.') || 'top level'}: ${issue.code}`);
    throw new Error(`The input does not match the schema at ${issues.slice(0, 5).join('; ')}`);
  }
  return result.data;
}

/**
 * The given titles the household already knows: in the library beyond a watchlist entry, marked as seen, or answered
 * as liked. And who turned each one down: a viewer by their answer, or with no viewer, "not for us".
 */
async function known(ids: string[], now: Date) {
  const db = getDb();
  const items = await db.select().from(libraryItems).where(inArray(libraryItems.titleId, ids));
  const episodes = await db.select().from(seriesEpisodes).where(inArray(seriesEpisodes.titleId, ids));
  const inLibrary = items
    // The history only tells a rewatch from a finish, and both are engaged
    .filter((item) => engagement(item, [], episodes.filter((e) => e.titleId === item.titleId), now).kind !== 'watchlist')
    .map((item) => item.titleId);
  const seenElsewhere = await db
    .select({ titleId: externalWatches.titleId })
    .from(externalWatches)
    .innerJoin(viewers, eq(viewers.id, externalWatches.viewerId))
    .where(and(inArray(externalWatches.titleId, ids), eq(viewers.active, true)));
  const liked = await db
    .select({ titleId: titleOpinions.titleId })
    .from(titleOpinions)
    .innerJoin(viewers, eq(viewers.id, titleOpinions.viewerId))
    .where(
      and(
        inArray(titleOpinions.titleId, ids),
        inArray(titleOpinions.opinion, ['favourite', 'liked']),
        eq(viewers.active, true),
      ),
    );
  return {
    engaged: new Set([...inLibrary, ...[...seenElsewhere, ...liked].map((row) => row.titleId)]),
    turnedDown: [...(await turnedDownAnswers(ids)), ...(await readDismissals(ids))],
  };
}

/**
 * Resolves each pick to a title. TMDB names films and series apart, so a held one is matched on the pair. A pick whose
 * requests fail resolves to nothing and its number is added to `failed`.
 */
async function resolvePicks(
  picks: CuratedPick[],
  api: typeof tmdb,
  request: Parameters<typeof resolveTitle>[1],
  failed: number[],
) {
  const found: (Resolved | undefined)[] = [];
  for (const [index, pick] of picks.entries()) {
    let resolved: Resolved | undefined;
    try {
      resolved = await resolveTitle(pick, request, api);
    } catch (error) {
      // Nothing can resolve with a rejected key
      if (isHttpStatus(error, 401)) throw error;
      failed.push(index + 1);
      console.warn(`curator-ingest: pick ${index + 1} could not be resolved: ${errorMessage(error)}`);
    }
    if (!resolved || !isImdbId(resolved.imdbId)) {
      found.push(undefined);
      continue;
    }
    // A held title may carry this TMDB id under another IMDb id (SPEC §4.1)
    const [held] = await getDb()
      .select({ imdbId: titles.imdbId })
      .from(titles)
      .where(and(eq(titles.type, pick.type), eq(titles.tmdbId, resolved.tmdbId)));
    found.push({ ...resolved, imdbId: held?.imdbId ?? resolved.imdbId });
  }
  return found;
}

/** SPEC §7.2 step 4. A title given twice counts once, at its first place. */
async function validate(output: Output, found: (Resolved | undefined)[], now: Date) {
  const ids = found.flatMap((title) => (title ? [title.imdbId] : []));
  const { engaged, turnedDown } = await known(ids, now);
  const since = new Date(now.getTime() - params.curator_brief_weeks * 7 * DAY_MS);
  const repeated = new Set((await picksSince(since)).map((pick) => pick.titleId));
  const viewerIds = new Map(
    (await getDb().select().from(viewers).where(eq(viewers.active, true))).map(({ slug, id }) => [slug, id]),
  );
  const seen = new Set<string>();
  return output.picks.map((pick, index): Checked => {
    const title = found[index];
    const viewerId = pick.audience === 'us' ? null : viewerIds.get(pick.audience)!;
    if (!title) return { pick, viewerId, outcome: 'unresolved' };
    const { imdbId } = title;
    const outcome = seen.has(imdbId)
      ? 'duplicate'
      : engaged.has(imdbId)
        ? 'engaged'
        : // A viewer's own answer counts for their picks and the shared ones, "not for us" for the shared ones (SPEC §7.2)
          turnedDown.some((mark) => mark.titleId === imdbId && (viewerId === null || mark.viewerId === viewerId))
          ? 'dismissed'
          : repeated.has(imdbId)
            ? 'repeated'
            : 'valid';
    seen.add(imdbId);
    return { pick, viewerId, found: title, outcome };
  });
}

/** An outage must not read as bad picks, so the reason names the requests that failed. */
function requireEnoughPicks(checked: Checked[], failed: number[]) {
  const valid = checked.filter((pick) => pick.outcome === 'valid').length;
  if (valid < params.curator_min_picks) {
    const requests = failed.length ? `; TMDB requests failed for picks ${failed.join(', ')}` : '';
    throw new Error(`${valid} valid picks, fewer than curator_min_picks (${params.curator_min_picks})${requests}`);
  }
}

/** The details of each valid title that is new or never enriched. A title without them cannot be added. */
async function fetchMissing(
  checked: Checked[],
  api: typeof tmdb,
  request: Parameters<typeof resolveTitle>[1],
  releaseRegions: readonly string[],
  failed: number[],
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
      details.set(found!.imdbId, await fetchDetails(pick.type, found!.tmdbId, api, request, releaseRegions));
    } catch (error) {
      if (isHttpStatus(error, 401)) throw error;
      failed.push(index + 1);
      console.warn(`curator-ingest: pick ${index + 1} has no details: ${errorMessage(error)}`);
      checked[index] = { pick, viewerId: entry.viewerId, outcome: 'unresolved' };
    }
  }
  return details;
}

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];
type Run = Pick<typeof curatorRuns.$inferInsert, 'startedAt' | 'finishedAt' | 'raw' | 'status' | 'failureReason'>;

/** Writes a run that has ended, with its picks and their sources. */
async function record(tx: Transaction, run: Run, checked: Checked[]) {
  const ids = checked.flatMap(({ found }) => (found ? [found.imdbId] : []));
  const held = new Set(
    (await tx.select({ imdbId: titles.imdbId }).from(titles).where(inArray(titles.imdbId, ids))).map(
      (title) => title.imdbId,
    ),
  );
  const [{ id: runId } = { id: 0 }] = await tx.insert(curatorRuns).values(run).returning({ id: curatorRuns.id });
  if (!checked.length) return runId;
  await tx.insert(curatorPicks).values(
    checked.map(({ pick: { title, year, type, reason }, viewerId, found, outcome }, index) => ({
      runId,
      position: index + 1,
      title,
      year,
      type,
      viewerId,
      reason,
      titleId: found && held.has(found.imdbId) ? found.imdbId : null,
      outcome,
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
  tx: Transaction,
  updates: NonNullable<Output['dossier_updates']>,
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
    else await addDossierVersion({ viewerId, body, note, source: 'curator', curatorRunId: runId }, tx);
  }
  return skipped;
}

/** A job that adds titles takes the shared genres and people in another order. Postgres then stops one of the two. */
async function retryDeadlock<T>(work: (tx: Transaction) => Promise<T>) {
  try {
    return await getDb().transaction(work);
  } catch (error) {
    if (!errorMessage(error).includes('deadlock detected')) throw error;
    return getDb().transaction(work);
  }
}

/**
 * Adds the valid titles to the catalogue with their details, source and vector, records the run and saves the dossier
 * revisions. One transaction, so that a failure leaves none of it (SPEC §7.2 step 5). The writes are first tried and
 * rolled back, so that none that depends on the input can fail after the embedding API was paid, and no row is locked
 * while it answers.
 */
async function store(
  run: () => Run,
  checked: Checked[],
  details: Awaited<ReturnType<typeof fetchMissing>>,
  updates: Output['dossier_updates'],
  embed: typeof embedDocuments,
) {
  const valid = checked.filter((pick) => pick.outcome === 'valid');
  const ids = valid.map(({ found }) => found!.imdbId);
  const { GEMINI_API_KEY: apiKey } = envSchema.pick({ GEMINI_API_KEY: true }).parse(process.env);
  if (!apiKey) throw new Error('GEMINI_API_KEY is not set: the curator-ingest job needs it to embed picks');
  const [last] = await getDb()
    .select({ finishedAt: curatorRuns.finishedAt })
    .from(curatorRuns)
    .where(eq(curatorRuns.status, 'succeeded'))
    .orderBy(desc(curatorRuns.startedAt), desc(curatorRuns.id))
    .limit(1);

  const write = async (tx: Transaction) => {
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
    if (updates?.length && refreshState(loadConfig()) === 'on') return ['the refresh job owns the dossiers'];
    return reviseDossiers(tx, updates ?? [], runId, last?.finishedAt);
  };

  let pending: Awaited<ReturnType<typeof pendingDocuments>> = [];
  await retryDeadlock(async (tx) => {
    await write(tx);
    pending = await pendingDocuments(tx, ids);
    tx.rollback();
  }).catch((error: unknown) => {
    if (!(error instanceof TransactionRollbackError)) throw error;
  });
  const vectors = pending.length ? (await embed(pending.map(({ document }) => document), { apiKey })).vectors : [];
  const skipped = await retryDeadlock(async (tx) => {
    const skipped = await write(tx);
    await saveVectors(tx, pending, vectors);
    return skipped;
  });
  for (const why of skipped) console.warn(`curator-ingest: a revision is left out: ${why}`);
}

/**
 * SPEC §7.2 steps 3 to 5: parses the curator's output, checks every pick and stores the survivors. A failed run is
 * recorded with its picks and their outcomes, changes nothing else, and throws.
 */
async function ingest(input: string, clients: Clients, now: Date) {
  const begun = performance.now();
  // Postgres holds no NUL in a text
  const raw = input.slice(0, MAX_INPUT_CHARS).replaceAll('\0', '');
  const ended = (outcome: Pick<Run, 'status' | 'failureReason'>): Run => ({
    startedAt: now,
    finishedAt: new Date(now.getTime() + Math.ceil(performance.now() - begun)),
    raw,
    ...outcome,
  });
  let checked: Checked[] = [];
  try {
    if (input.length > MAX_INPUT_CHARS) throw new Error(`The input is over ${MAX_INPUT_CHARS} characters`);
    const { viewers: configured, language, region, releaseRegions } = loadConfig();
    const output = parseOutput(input, curatorOutputSchema(configured));
    const { TMDB_API_KEY: apiKey } = envSchema.pick({ TMDB_API_KEY: true }).parse(process.env);
    if (!apiKey) throw new Error('TMDB_API_KEY is not set: the curator-ingest job needs it to resolve picks');

    const limit = retrying(throttle(REQUEST_INTERVAL_MS));
    const api: typeof tmdb = {
      searchMovies: limit(clients.tmdb.searchMovies),
      searchSeries: limit(clients.tmdb.searchSeries),
      fetchExternalIds: limit(clients.tmdb.fetchExternalIds),
      fetchMovie: limit(clients.tmdb.fetchMovie),
      fetchSeries: limit(clients.tmdb.fetchSeries),
    };
    const request = { apiKey, language, region };
    const failed: number[] = [];
    checked = await validate(output, await resolvePicks(output.picks, api, request, failed), now);
    requireEnoughPicks(checked, failed);
    const details = await fetchMissing(checked, api, request, releaseRegions, failed);
    requireEnoughPicks(checked, failed);
    await store(() => ended({ status: 'succeeded' }), checked, details, output.dossier_updates, clients.embed);
  } catch (error) {
    const failed = ended({ status: 'failed', failureReason: errorMessage(error) || 'The run failed' });
    const save = (picks: Checked[]) => getDb().transaction((tx) => record(tx, failed, picks));
    await save(checked)
      // The run itself is worth more than its picks
      .catch(() => save([]))
      .catch((recordError: unknown) => console.error(`curator-ingest: cannot record the run: ${errorMessage(recordError)}`));
    throw error;
  }

  const counts = Object.entries(Object.groupBy(checked, (pick) => pick.outcome))
    .map(([outcome, picks]) => `${picks.length} ${outcome}`)
    .join(', ');
  console.log(`curator-ingest: ${checked.length} picks, ${counts}`);
  const valid = checked.filter((pick) => pick.outcome === 'valid').length;
  return { rowsRead: checked.length, rowsWritten: valid, rowsSkipped: checked.length - valid };
}

/** One ingest at a time: two would each take the picks the other has not yet written. */
export async function curatorIngest(
  input: string,
  clients: Clients = { tmdb, embed: embedDocuments },
  now = new Date(),
) {
  // The lock lasts as long as this transaction, which writes nothing itself
  return getDb().transaction(async (tx) => {
    const { rows } = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext('stralgo.curator-ingest')) as locked`);
    if (!rows[0]?.locked) throw new Error('Another curator-ingest is running');
    return ingest(input, clients, now);
  });
}

/** The start of the stream, up to just past the most an ingest takes. */
export async function readInput(stream: NodeJS.ReadableStream) {
  let input = '';
  for await (const chunk of stream.setEncoding('utf8')) {
    input += chunk;
    if (input.length > MAX_INPUT_CHARS) break;
  }
  return input;
}

/** The job: the curator's output on standard input. */
export const curatorIngestFromStdin = async () => curatorIngest(await readInput(process.stdin));

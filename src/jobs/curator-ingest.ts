import { text } from 'node:stream/consumers';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { z } from 'zod';
import { loadConfig } from '../config.js';
import { picksSince } from '../db/curator.js';
import { addDossierVersion } from '../db/dossiers.js';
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
import { embedDocuments } from '../sources/embeddings.js';
import {
  fetchExternalIds,
  fetchMovie,
  fetchSeries,
  resolveTitle,
  searchMovies,
  searchSeries,
} from '../sources/tmdb.js';
import { embedTitlesById } from './embed.js';
import { fetchDetails, isHttpStatus, REQUEST_INTERVAL_MS, retrying, throttle, writeDetails } from './enrich.js';
import { isImdbId } from './library-row.js';

const DAY_MS = 86_400_000;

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

/** The given titles the household already knows: in the library beyond a watchlist entry, or marked as seen. */
async function engagedWith(ids: string[], now: Date) {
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
    .where(inArray(externalWatches.titleId, ids));
  const answeredAsSeen = await db
    .select({ titleId: titleOpinions.titleId })
    .from(titleOpinions)
    .where(and(inArray(titleOpinions.titleId, ids), inArray(titleOpinions.opinion, ['favourite', 'liked', 'disliked'])));
  return new Set([...inLibrary, ...[...seenElsewhere, ...answeredAsSeen].map((row) => row.titleId)]);
}

/** Resolves each pick to a title. TMDB names films and series apart, so a held one is matched on the pair. */
async function resolvePicks(picks: CuratedPick[], api: typeof tmdb, request: Parameters<typeof resolveTitle>[1]) {
  const found: (Resolved | undefined)[] = [];
  for (const [index, pick] of picks.entries()) {
    try {
      const resolved = await resolveTitle(pick, request, api);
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
    } catch (error) {
      // Nothing can resolve with a rejected key
      if (isHttpStatus(error, 401)) throw error;
      console.warn(`curator-ingest: pick ${index + 1} could not be resolved: ${errorMessage(error)}`);
      found.push(undefined);
    }
  }
  return found;
}

/** SPEC §7.2 step 4. A title given twice counts once, at its first place. */
async function validate(output: Output, found: (Resolved | undefined)[], dismissed: ReadonlySet<string>, now: Date) {
  const ids = found.flatMap((title) => (title ? [title.imdbId] : []));
  const engaged = await engagedWith(ids, now);
  const since = new Date(now.getTime() - params.picked_window_weeks * 7 * DAY_MS);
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
        : dismissed.has(imdbId)
          ? 'dismissed'
          : repeated.has(imdbId)
            ? 'repeated'
            : 'valid';
    seen.add(imdbId);
    return { pick, viewerId, found: title, outcome };
  });
}

function requireEnoughPicks(checked: Checked[]) {
  const valid = checked.filter((pick) => pick.outcome === 'valid').length;
  if (valid < params.curator_min_picks) {
    throw new Error(`${valid} valid picks, fewer than curator_min_picks (${params.curator_min_picks})`);
  }
}

/** The details of each valid title that is new or never enriched. A title without them cannot be added. */
async function fetchMissing(
  checked: Checked[],
  api: typeof tmdb,
  request: Parameters<typeof resolveTitle>[1],
  releaseRegions: readonly string[],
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
      console.warn(`curator-ingest: pick ${index + 1} has no details: ${errorMessage(error)}`);
      checked[index] = { pick, viewerId: entry.viewerId, outcome: 'unresolved' };
    }
  }
  return details;
}

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];
type Run = Pick<typeof curatorRuns.$inferInsert, 'startedAt' | 'raw' | 'status' | 'failureReason'>;

/** Writes a run that has ended, with its picks and their sources. */
async function record(tx: Transaction, run: Run, checked: Checked[]) {
  const ids = checked.flatMap(({ found }) => (found ? [found.imdbId] : []));
  const held = new Set(
    (await tx.select({ imdbId: titles.imdbId }).from(titles).where(inArray(titles.imdbId, ids))).map(
      (title) => title.imdbId,
    ),
  );
  const [{ id: runId } = { id: 0 }] = await tx
    .insert(curatorRuns)
    .values({ ...run, finishedAt: new Date() })
    .returning({ id: curatorRuns.id });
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

/** Saves each revision as a new version of a dossier the household already has (SPEC §7.4). */
async function reviseDossiers(tx: Transaction, updates: NonNullable<Output['dossier_updates']>, runId: number) {
  const viewerIds = new Map((await tx.select().from(viewers)).map(({ slug, id }) => [slug, id]));
  for (const { subject, body, note } of updates) {
    const viewerId = subject === 'us' ? null : viewerIds.get(subject)!;
    const [existing] = await tx
      .select({ id: tasteDossiers.id })
      .from(tasteDossiers)
      .where(viewerId === null ? isNull(tasteDossiers.viewerId) : eq(tasteDossiers.viewerId, viewerId))
      .limit(1);
    if (!existing) {
      console.warn('curator-ingest: an update names a subject with no dossier, and is left out');
      continue;
    }
    await addDossierVersion({ viewerId, body, note, source: 'curator', curatorRunId: runId }, tx);
  }
}

/**
 * Adds the valid titles to the catalogue with their details, source and vector, records the run and saves the dossier
 * revisions. One transaction,
 * so that a failure part way, such as the embedding API's, leaves none of it (SPEC §7.2 step 5).
 */
async function store(
  run: Run,
  checked: Checked[],
  details: Awaited<ReturnType<typeof fetchMissing>>,
  updates: Output['dossier_updates'],
  embed: typeof embedDocuments,
) {
  const valid = checked.filter((pick) => pick.outcome === 'valid');
  const ids = valid.map(({ found }) => found!.imdbId);
  const { GEMINI_API_KEY: apiKey } = envSchema.pick({ GEMINI_API_KEY: true }).parse(process.env);
  if (!apiKey) throw new Error('GEMINI_API_KEY is not set: the curator-ingest job needs it to embed picks');

  await getDb().transaction(async (tx) => {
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
    await embedTitlesById(tx, ids, apiKey, embed);
    const runId = await record(tx, run, checked);
    await reviseDossiers(tx, updates ?? [], runId);
  });
}

/**
 * SPEC §7.2 steps 3 to 5: parses the curator's output, checks every pick and stores the survivors. A failed run is
 * recorded with its picks and their outcomes, changes nothing else, and throws.
 */
export async function curatorIngest(
  input: string,
  clients: Clients = { tmdb, embed: embedDocuments },
  now = new Date(),
  // The titles the household dismissed, which T037 supplies
  dismissed: ReadonlySet<string> = new Set(),
) {
  // Postgres holds no NUL in a text
  const run = { startedAt: now, raw: input.replaceAll('\0', '') };
  let checked: Checked[] = [];
  try {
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
    checked = await validate(output, await resolvePicks(output.picks, api, request), dismissed, now);
    requireEnoughPicks(checked);
    const details = await fetchMissing(checked, api, request, releaseRegions);
    requireEnoughPicks(checked);
    await store({ ...run, status: 'succeeded' }, checked, details, output.dossier_updates, clients.embed);
  } catch (error) {
    const failed = { ...run, status: 'failed' as const, failureReason: errorMessage(error) };
    await getDb()
      .transaction((tx) => record(tx, failed, checked))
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

/** The job: the curator's output on standard input. */
export const curatorIngestFromStdin = async () => curatorIngest(await text(process.stdin));

import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { firstReleaseRegions } from '../db/households.js';
import { loadSettings } from '../db/settings.js';
import { getDb, type HouseholdDb, type Queries } from '../db/index.js';
import { bringAfterLove, rebuildAfterAnswers, requestJob } from '../db/job-requests.js';
import {
  failLookup,
  finishAddition,
  finishLookup,
  type Found,
  insertPerson,
  personTitlesWithoutVector,
  startAddition,
  startLookup,
  titleByTmdbId,
  withoutVector,
} from '../db/lookups.js';
import { giverOf } from '../db/accounts.js';
import { readViewerOpinions, writeOpinion } from '../db/opinions.js';
import { titles, titleSources, titleYears } from '../db/schema/index.js';
import { folded } from '../db/title-search.js';
import { writePersonTaste } from '../db/tastes.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import { BATCH_SIZE, embedDocuments } from '../sources/embeddings.js';
import { fetchSeriesMeta } from '../sources/stremio.js';
import {
  fetchExternalIds,
  fetchMovie,
  fetchSeasonList,
  fetchSeasons,
  fetchSeries,
  searchMovies,
  searchPersons,
  searchSeries,
} from '../sources/tmdb.js';
import { judgeSoon } from './categories.js';
import { pendingDocuments, saveVectors } from './embed.js';
import { fetchDetails, isHttpStatus, retrying, saveEpisodes, tmdbTurn, writeDetails } from './enrich.js';
import { expand } from './expand.js';
import { isImdbId } from './library-row.js';
import { findWhole } from './split-series.js';

// SPEC §8.3: what a page shows of one search
const RESULTS = 10;
const KNOWN_TITLES = 3;

export const tmdb = {
  searchMovies,
  searchSeries,
  searchPersons,
  fetchExternalIds,
  fetchMovie,
  fetchSeries,
  fetchSeasonList,
  fetchSeasons,
  fetchSeriesMeta,
};

export const parseId = (args: string[]) => z.tuple([z.coerce.number().int().positive()]).parse(args)[0];
export const parseTitleIds = (args: string[]) =>
  z.tuple([z.string().transform((ids) => ids.split(',')).pipe(z.array(z.string().refine(isImdbId)))]).parse(args)[0];

export async function tmdbRequestSettings(db: HouseholdDb) {
  const { TMDB_API_KEY: apiKey } = envSchema.pick({ TMDB_API_KEY: true }).parse(process.env);
  if (!apiKey) throw new Error('TMDB_API_KEY is not set: a lookup needs it');
  const { language, region } = await loadSettings(db);
  return { firstRegions: await firstReleaseRegions(), request: { apiKey, language, region } };
}

export function limitedClient(client: typeof tmdb): typeof tmdb {
  const limit = retrying(tmdbTurn);
  return {
    searchMovies: limit(client.searchMovies),
    searchSeries: limit(client.searchSeries),
    searchPersons: limit(client.searchPersons),
    fetchExternalIds: limit(client.fetchExternalIds),
    fetchMovie: limit(client.fetchMovie),
    fetchSeries: limit(client.fetchSeries),
    fetchSeasonList: limit(client.fetchSeasonList),
    fetchSeasons: limit(client.fetchSeasons),
    fetchSeriesMeta: client.fetchSeriesMeta,
  };
}

const yearOf = (date: string | null) => (date ? Number(date.slice(0, 4)) : null);

async function findTitles(query: string, client: typeof tmdb, tmdbRequest: Parameters<typeof searchMovies>[1]) {
  const films = (await client.searchMovies(query, tmdbRequest)).results.map(
    ({ id, title, release_date, popularity, poster_path }): Found => ({
      tmdbId: id, type: 'movie', name: title, department: null, year: yearOf(release_date),
      imagePath: poster_path ?? null, popularity, known: [],
    }),
  );
  const shows = (await client.searchSeries(query, tmdbRequest)).results.map(
    ({ id, name, first_air_date, popularity, poster_path }): Found => ({
      tmdbId: id, type: 'series', name, department: null, year: yearOf(first_air_date),
      imagePath: poster_path ?? null, popularity, known: [],
    }),
  );
  // The name itself first, then the most popular, so that films and series share the list
  const exact = ({ name }: Found) => Number(folded(name) === folded(query));
  return [...films, ...shows].sort((a, b) => exact(b) - exact(a) || b.popularity - a.popularity);
}

const findPeople = async (query: string, client: typeof tmdb, tmdbRequest: Parameters<typeof searchPersons>[1]) =>
  (await client.searchPersons(query, tmdbRequest)).results.map(
    ({ id, name, popularity, known_for_department, profile_path, known_for }): Found => ({
      tmdbId: id,
      type: null,
      name,
      department: known_for_department ?? null,
      year: null,
      imagePath: profile_path ?? null,
      popularity,
      known: known_for
        .flatMap((work) => {
          const title = work.title ?? work.name;
          return title ? [{ name: title, year: yearOf(work.release_date ?? work.first_air_date) }] : [];
        })
        .slice(0, KNOWN_TITLES),
    }),
  );

/** Searches TMDB for a page (SPEC §8.3). The search words are read from the lookup and appear in no log. */
export async function lookup(db: HouseholdDb, id: number, client: typeof tmdb = tmdb) {
  const search = await startLookup(db, id);
  if (!search) return;
  try {
    const { request: tmdbRequest } = await tmdbRequestSettings(db);
    const find = search.subject === 'person' ? findPeople : findTitles;
    await finishLookup(db, id, (await find(search.query, limitedClient(client), tmdbRequest)).slice(0, RESULTS));
  } catch (error) {
    console.warn(`lookup ${id} failed: ${errorMessage(error)}`);
    await failLookup(db, id);
  }
}

/** Asks for vectors, categories and new rows after titles were stored for a page. */
async function prepare(db: HouseholdDb, titleIds: string[]) {
  if (titleIds.length) await requestJob(db, 'embed-added', titleIds.join());
  await judgeSoon(db);
  await rebuildAfterAnswers(db);
}

type Picked = NonNullable<Awaited<ReturnType<typeof startAddition>>>;

type TitleSource = (typeof titleSources.$inferSelect)['source'];

const recordSource = (db: Queries, titleId: string, source: TitleSource) =>
  db.insert(titleSources).values({ titleId, source }).onConflictDoNothing();

/** What was picked, or what another service names: that one has no popularity yet. */
type Wanted = Pick<Found, 'tmdbId' | 'type' | 'name' | 'year' | 'department' | 'imagePath'> & { popularity: number | null };

type Stored = { outcome: 'gone' | 'no_imdb_id' } | { outcome: 'added'; titleId: string; covered?: true };

/** Stores the picked title whole, in one write, unless the catalogue holds it already (SPEC §4.2). */
export async function storeTitle(db: HouseholdDb, { result }: { result: Wanted }, client: typeof tmdb, source: TitleSource = 'added'): Promise<Stored> {
  const { tmdbId, type, name, popularity } = result;
  const titleType = type!;
  let titleId = await titleByTmdbId(titleType, tmdbId);
  if (!titleId) {
    const { firstRegions, request: tmdbRequest } = await tmdbRequestSettings(db);
    const gone = (error: unknown) => {
      if (isHttpStatus(error, 404)) return undefined;
      throw error;
    };
    const external = await client.fetchExternalIds(titleType, tmdbId, tmdbRequest).catch(gone);
    if (!external) return { outcome: 'gone' };
    const imdbId = external.imdb_id;
    if (!imdbId || !isImdbId(imdbId)) {
      return titleType === 'series' ? storeCovering(db, result, client, tmdbRequest, source) : { outcome: 'no_imdb_id' };
    }
    const details = await fetchDetails(titleType, tmdbId, client, tmdbRequest, firstRegions).catch(gone);
    if (!details) return { outcome: 'gone' };
    await db.transaction(async (tx) => {
      // Waits for another that stores the same title, then finds it there
      const inserted = await tx
        .insert(titles)
        .values({ imdbId, tmdbId, type: titleType, name, popularity })
        .onConflictDoNothing()
        .returning({ id: titles.imdbId });
      // One the sync made and TMDB was never asked about is completed
      const bare =
        !inserted.length &&
        (await tx.$count(titles, sql`${titles.imdbId} = ${imdbId} and ${titles.tmdbId} is null`)) > 0;
      if (!inserted.length && !bare) return;
      await writeDetails(tx, imdbId, titleType, tmdbId, details);
      await recordSource(tx, imdbId, source);
    });
    titleId = (await titleByTmdbId(titleType, tmdbId)) ?? imdbId;
  }
  await recordSource(db, titleId, source);
  return { outcome: 'added', titleId };
}

/** For a series with no IMDb id of its own: the title that covers it, with all its seasons (SPEC §4.1). */
async function storeCovering(db: HouseholdDb, result: Wanted, client: typeof tmdb, request: Parameters<typeof findWhole>[1], source: TitleSource): Promise<Stored> {
  const whole = await findWhole(result, request, client);
  if (!whole) return { outcome: 'no_imdb_id' };
  const { tmdbId, name, popularity, years, episodes } = whole;
  const stored = await storeTitle(db, { result: { ...result, tmdbId, name, popularity } }, client, source);
  if (stored.outcome !== 'added') return stored;
  await saveEpisodes(episodes.map((episode) => ({ ...episode, titleId: stored.titleId })));
  // IMDb's own years take their place at the next `imdb-genres`
  if (years) await db.insert(titleYears).values({ ...years, titleId: stored.titleId }).onConflictDoNothing();
  return { ...stored, covered: true };
}

async function addTitle(db: HouseholdDb, pick: Picked, client: typeof tmdb) {
  const stored = await storeTitle(db, pick, client);
  if (stored.outcome !== 'added') return stored;
  const { opinion, answeredAt } = pick.addition;
  // The title that covers the pick may have been answered already: that answer is not written over unseen
  const answered =
    stored.covered &&
    (await readViewerOpinions(db, pick.viewerId)).some((one) => one.titleId === stored.titleId && one.opinion !== 'skip');
  if (!answered) {
    await writeOpinion(db, {
      titleId: stored.titleId,
      viewerId: pick.viewerId,
      opinion: opinion!,
      updatedAt: answeredAt,
      givenBy: await giverOf(db, pick.userId, pick.viewerId),
    });
  }
  await prepare(db, await withoutVector([stored.titleId]));
  return stored;
}

async function addPerson(db: HouseholdDb, { addition, result, viewerId, userId }: Picked) {
  const { tmdbId: personId, name } = result;
  await insertPerson({ id: personId, name, profilePath: result.imagePath, profileFetchedAt: new Date() });
  await writePersonTaste(db, {
    viewerId,
    personId,
    answer: addition.taste!,
    answeredAt: addition.answeredAt,
    givenBy: await giverOf(db, userId, viewerId),
  });
  if (addition.taste === 'favourite' || addition.taste === 'love') await bringAfterLove(db, personId);
  if (addition.taste !== 'skip') await rebuildAfterAnswers(db);
  return { outcome: 'added' as const, titleId: null };
}

/** Adds what a viewer picked from a lookup, and keeps their answer (SPEC §8.3). */
export async function add(db: HouseholdDb, id: number, client: typeof tmdb = tmdb) {
  const pick = await startAddition(db, id);
  if (!pick) return;
  try {
    const done = pick.result.type ? await addTitle(db, pick, limitedClient(client)) : await addPerson(db, pick);
    await finishAddition(db, id, done.outcome, 'titleId' in done ? done.titleId : null);
  } catch (error) {
    console.warn(`add ${id} failed: ${errorMessage(error)}`);
    await finishAddition(db, id, 'failed');
  }
}

/** Brings in a loved person's films and series, by the rules and limits of the `people` source (SPEC §4.2). */
export async function bring(db: HouseholdDb, personId: number, client?: Parameters<typeof expand>[2]) {
  try {
    await expand(db, ['people'], client, new Date(), [personId]);
  } finally {
    // What was stored before a failure still counts
    const stored = await personTitlesWithoutVector(personId);
    if (stored.length) await prepare(db, stored);
  }
}

/**
 * Vectors for titles a page added, without waiting for the daily chain (SPEC §4.6). It costs what that chain would:
 * a title is embedded once. It runs in turn with the chains, so never beside their `embed`.
 */
export async function embedAdded(titleIds: string[], client: typeof embedDocuments = embedDocuments) {
  const nothing = { rowsRead: titleIds.length, rowsWritten: 0, rowsSkipped: titleIds.length };
  const { GEMINI_API_KEY: apiKey } = envSchema.pick({ GEMINI_API_KEY: true }).parse(process.env);
  if (!apiKey) {
    console.log('embed added: GEMINI_API_KEY is not set, the titles wait for it');
    return nothing;
  }
  return getDb().transaction(async (tx) => {
    const { rows } = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext('stralgo.embed')) as locked`);
    if (!rows[0]?.locked) return nothing;
    const pending = await pendingDocuments(tx, titleIds);
    for (let start = 0; start < pending.length; start += BATCH_SIZE) {
      const batch = pending.slice(start, start + BATCH_SIZE);
      const { vectors } = await client(batch.map(({ document }) => document), { apiKey });
      await saveVectors(tx, batch, vectors);
    }
    return { rowsRead: titleIds.length, rowsWritten: pending.length, rowsSkipped: titleIds.length - pending.length };
  });
}

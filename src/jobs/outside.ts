import { eq } from 'drizzle-orm';
import { rebuildAfterAnswers } from '../db/job-requests.js';
import { getDb } from '../db/index.js';
import { applyMarks, applyRatings, type Item, readSources, readWaitingItems, settleItem, type Source } from '../db/outside.js';
import { titles } from '../db/schema/index.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import { fetchSeriesMeta } from '../sources/stremio.js';
import {
  fetchExternalIds,
  fetchMovie,
  fetchSeasonList,
  fetchSeasons,
  fetchSeries,
  findByImdbId,
  searchMovies,
  searchPersons,
  searchSeries,
} from '../sources/tmdb.js';
import { retrying, tmdbTurn } from './enrich.js';
import { limitedClient, storeTitle, tmdbRequestSettings } from './lookup.js';

const tmdb = {
  findByImdbId,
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

type Tmdb = typeof tmdb;

/**
 * What a kind of source reads before its items are matched, such as a connection or a feed, stored with `addItems`.
 * A file was read when it was uploaded, so it has none.
 */
const readers: Partial<Record<Source['kind'], (source: Source) => Promise<void>>> = {};

/**
 * The item's title, or null where it has none. `ask` gives the client of TMDB, and throws where none is to be asked: a
 * matcher that throws leaves its item waiting for the next run.
 */
type Matcher = (item: Item, ask: () => Tmdb) => Promise<string | null>;

const matchByImdbId: Matcher = async ({ imdbId, type, name, year }, ask) => {
  const [held] = await getDb().select({ id: titles.imdbId }).from(titles).where(eq(titles.imdbId, imdbId!));
  if (held) return held.id;
  const client = ask();
  const { request } = await tmdbRequestSettings();
  const found = await client.findByImdbId(imdbId!, request);
  const [film] = found.movie_results;
  const [show] = found.tv_results;
  // The kind the source names goes first. An episode is neither a film nor a series
  const series = show && (type === 'series' || !film);
  const match = series ? show : film;
  if (!match) return null;
  const result = {
    tmdbId: match.id,
    type: series ? ('series' as const) : ('movie' as const),
    name,
    year,
    popularity: null,
    department: null,
    imagePath: null,
  };
  const stored = await storeTitle({ result }, client, 'outside');
  return stored.outcome === 'added' ? stored.titleId : null;
};

// T131: an item with TMDB's id and none of IMDb's
const matchByTmdbId: Matcher = async () => null;

// T132 and T133: an item with a name alone
const matchByName: Matcher = async () => null;

const matcherOf = (item: Item): Matcher => (item.imdbId ? matchByImdbId : item.tmdbId ? matchByTmdbId : matchByName);

async function readAll() {
  for (const source of await readSources()) {
    try {
      await readers[source.kind]?.(source);
    } catch (error) {
      console.warn(`outside: source ${source.id} was not read: ${errorMessage(error)}`);
    }
  }
}

/**
 * Matches what waits to titles. After `outside_max_failures_in_row` failures TMDB is asked no more in this run: the
 * items the catalogue holds are still matched.
 */
async function matchWaiting(client: Tmdb) {
  const limit = retrying(tmdbTurn);
  const limited: Tmdb = { ...limitedClient(client), findByImdbId: limit(client.findByImdbId) };
  const waiting = await readWaitingItems();
  const counts = { read: waiting.length, matched: 0, unmatched: 0, left: 0 };
  let inARow = 0;
  let gaveUp = false;
  for (const item of waiting) {
    let asked = false;
    const ask = () => {
      if (gaveUp) throw new Error('TMDB is not asked again in this run');
      asked = true;
      return limited;
    };
    try {
      const titleId = await matcherOf(item)(item, ask);
      await settleItem(item.id, titleId);
      counts[titleId ? 'matched' : 'unmatched'] += 1;
      if (asked) inARow = 0;
    } catch (error) {
      counts.left += 1;
      if (!asked) continue;
      inARow += 1;
      if (counts.left === 1) console.warn(`outside: a title waits: ${errorMessage(error)}`);
      // A key that is refused, or missing, is so for every title
      gaveUp = inARow >= params.outside_max_failures_in_row || /HTTP 401$|TMDB_API_KEY/.test(errorMessage(error));
    }
  }
  return counts;
}

/**
 * The job `outside` (SPEC §10.4): reads what is connected, matches what waits, writes the marks and the answers. A
 * second run with nothing new writes nothing.
 */
export async function outside(client: Tmdb = tmdb) {
  await readAll();
  const { read, matched, unmatched, left } = await matchWaiting(client);
  const marks = await applyMarks();
  const answers = await applyRatings();
  if (marks + answers) await rebuildAfterAnswers();
  console.log(`outside: ${matched} matched, ${unmatched} not matched, ${left} waiting, ${marks} marks, ${answers} answers`);
  return { rowsRead: read, rowsWritten: matched + unmatched + marks + answers, rowsSkipped: left };
}

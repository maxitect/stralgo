import { countDistinct, eq, max } from 'drizzle-orm';
import { rebuildAfterAnswers } from '../db/job-requests.js';
import type { HouseholdDb } from '../db/index.js';
import { traktApplication } from '../db/settings.js';
import { titleByTmdbId } from '../db/lookups.js';
import {
  applyMarks,
  applyRatings,
  type Item,
  noteRefusal,
  readSources,
  readWaitingItems,
  settleItem,
  type Source,
  storeRead,
} from '../db/outside.js';
import { outsidePlays, titles } from '../db/schema/index.js';
import { markSignInAgain, storeTraktRead, withTokens } from '../db/trakt.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import { fetchFeed } from '../sources/letterboxd.js';
import { fetchSeriesMeta } from '../sources/stremio.js';
import {
  fetchExternalIds,
  fetchMovie,
  fetchSeasonList,
  fetchSeasons,
  fetchSeries,
  findByImdbId,
  resolveTitle,
  searchMovies,
  searchPersons,
  searchSeries,
} from '../sources/tmdb.js';
import { history, lastActivity, ratings, renewTokens, TraktError } from '../sources/trakt.js';
import { retrying, tmdbTurn } from './enrich.js';
import { limitedClient, storeTitle, tmdbRequestSettings } from './lookup.js';
import { matchName } from './match-name.js';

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

// An access token is renewed once it ends within this
const RENEW_WITHIN_MS = 86_400_000;

/**
 * Reads a connected Trakt account (SPEC §4.7): every rating, and the history since the latest play read, whole every
 * `outside_trakt_whole_read_days`. Between those it asks for the times of last activity first, and reads no further
 * where nothing is new. An account that Trakt refuses waits for a new sign-in.
 */
async function readTrakt(db: HouseholdDb, source: Source) {
  const keys = await traktApplication(db);
  if (!keys) return;
  const connection = await withTokens(db, source.id, RENEW_WITHIN_MS, (refreshToken, redirectUri) =>
    renewTokens(keys, refreshToken, redirectUri),
  );
  if (!connection) return;
  const { accessToken, expiresAt, historyReadTo, wholeReadAt } = connection;
  try {
    const at = new Date();
    const whole = !wholeReadAt || at.getTime() - wholeReadAt.getTime() >= params.outside_trakt_whole_read_days * 86_400_000;
    if (!whole && source.readAt) {
      const latest = await lastActivity(keys, accessToken);
      if (!latest || latest <= source.readAt) return;
    }
    const plays = await history(keys, accessToken, whole ? undefined : (historyReadTo ?? undefined));
    const rated = await ratings(keys, accessToken);
    await storeTraktRead(db, source.id, [...plays, ...rated], at, whole);
  } catch (error) {
    // Ended at Trakt by the person, say: the token is good no more
    if (!(error instanceof TraktError) || error.status !== 401) throw error;
    await markSignInAgain(db, source.id, expiresAt);
  }
}

/**
 * What a kind of source reads before its items are matched, such as a connection or a feed, stored with `addItems`.
 * A file was read when it was uploaded, so it has none.
 */
const readers: Partial<Record<Source['kind'], (db: HouseholdDb, source: Source) => Promise<void>>> = {
  letterboxd_feed: readDiary,
  trakt: readTrakt,
};

const dayOf = (at: Date | null) => at?.toISOString().slice(0, 10);

/** A member's feed, asked for once a day (SPEC §4.7), whether it was given or refused. */
async function readDiary(db: HouseholdDb, { id, name, readAt, refusedAt }: Source) {
  const now = new Date();
  if ([readAt, refusedAt].some((at) => dayOf(at) === dayOf(now))) return;
  const feed = await fetchFeed(name);
  if ('refused' in feed) await noteRefusal(db, id, feed.refused, now);
  else await storeRead(db, id, feed.items, now);
}

/**
 * The item's title, or null where it has none. `ask` gives the client of TMDB, and throws where none is to be asked: a
 * matcher that throws leaves its item waiting for the next run.
 */
type Matcher = (db: HouseholdDb, item: Item, ask: () => Tmdb) => Promise<string | null>;

const matchByImdbId: Matcher = async (db, { imdbId, type, name, year }, ask) => {
  const [held] = await db.select({ id: titles.imdbId }).from(titles).where(eq(titles.imdbId, imdbId!));
  if (held) return held.id;
  const client = ask();
  const { request } = await tmdbRequestSettings(db);
  const found = await client.findByImdbId(imdbId!, request);
  const [film] = found.movie_results;
  const [show] = found.tv_results;
  // The kind the source names goes first. An episode is neither a film nor a series
  const series = show && (type === 'series' || !film);
  const match = series ? show : film;
  if (!match) return null;
  return addByTmdbId(db, match.id, series ? 'series' : 'movie', { name, year }, client);
};

/** Adds the title of TMDB's id, as a viewer's pick is added (SPEC §4.2). Null where it has no IMDb id. */
async function addByTmdbId(db: HouseholdDb, tmdbId: number, type: 'movie' | 'series', { name, year }: Pick<Item, 'name' | 'year'>, client: Tmdb) {
  const result = { tmdbId, type, name, year, popularity: null, department: null, imagePath: null };
  const stored = await storeTitle(db, { result }, client, 'outside');
  return stored.outcome === 'added' ? stored.titleId : null;
}

// An item with TMDB's id and none of IMDb's
const matchByTmdbId: Matcher = async (db, { tmdbId, type, name, year }, ask) => {
  const kind = type ?? 'movie';
  return (await titleByTmdbId(kind, tmdbId!)) ?? addByTmdbId(db, tmdbId!, kind, { name, year }, ask());
};

/** A name, a year and a type, resolved as the curator's picks are (SPEC §7.2). */
const matchByNameAndYear: Matcher = async (db, { name, year, type }, ask) => {
  const client = ask();
  const { request } = await tmdbRequestSettings(db);
  const found = await resolveTitle({ title: name, year: year!, type: type! }, request, client);
  return found ? addByTmdbId(db, found.tmdbId, type!, { name, year }, client) : null;
};

// An item with a name, a type and no year, as Netflix's file gives: the day of its latest play bounds its release
const matchByNameAlone: Matcher = async (db, { id, name, type }, ask) => {
  const [play] = await db
    .select({ latest: max(outsidePlays.watchedAt), season: max(outsidePlays.season), episodes: countDistinct(outsidePlays.episode) })
    .from(outsidePlays)
    .where(eq(outsidePlays.itemId, id));
  if (!type || !play?.latest) return null;
  const client = ask();
  const { request } = await tmdbRequestSettings(db);
  const wanted = {
    name,
    type,
    latest: play.latest.toISOString().slice(0, 10),
    numbered: (play.season ?? 0) > 0,
    episodes: play.episodes,
  };
  const match = await matchName(wanted, client, request);
  if (typeof match === 'string') return null;
  return addByTmdbId(db, match.tmdbId, match.type, match, client);
};

const matchByName: Matcher = (db, item, ask) => (item.year && item.type ? matchByNameAndYear : matchByNameAlone)(db, item, ask);

const matcherOf = (item: Item): Matcher => (item.imdbId ? matchByImdbId : item.tmdbId ? matchByTmdbId : matchByName);

async function readAll(db: HouseholdDb) {
  for (const source of await readSources(db)) {
    try {
      await readers[source.kind]?.(db, source);
    } catch (error) {
      console.warn(`outside: source ${source.id} was not read: ${errorMessage(error)}`);
    }
  }
}

/**
 * Matches what waits to titles. After `outside_max_failures_in_row` failures TMDB is asked no more in this run: the
 * items the catalogue holds are still matched. So are they once the run has added `outside_titles_a_run` titles: the
 * rest wait for the next run.
 */
async function matchWaiting(db: HouseholdDb, client: Tmdb) {
  const limit = retrying(tmdbTurn);
  const limited: Tmdb = { ...limitedClient(client), findByImdbId: limit(client.findByImdbId) };
  const waiting = await readWaitingItems(db);
  const counts = { read: waiting.length, matched: 0, unmatched: 0, left: 0 };
  let inARow = 0;
  let gaveUp = false;
  const held = await db.$count(titles);
  let full = false;
  for (const item of waiting) {
    let asked = false;
    const ask = () => {
      if (gaveUp || full) throw new Error('TMDB is not asked again in this run');
      asked = true;
      return limited;
    };
    try {
      const titleId = await matcherOf(item)(db, item, ask);
      await settleItem(db, item.id, titleId);
      counts[titleId ? 'matched' : 'unmatched'] += 1;
      if (asked) {
        inARow = 0;
        full = (await db.$count(titles)) - held >= params.outside_titles_a_run;
      }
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
export async function outside(db: HouseholdDb, client: Tmdb = tmdb) {
  await readAll(db);
  const { read, matched, unmatched, left } = await matchWaiting(db, client);
  const marks = await applyMarks(db);
  const answers = await applyRatings(db);
  if (marks + answers) await rebuildAfterAnswers(db);
  console.log(`outside: ${matched} matched, ${unmatched} not matched, ${left} waiting, ${marks} marks, ${answers} answers`);
  return { rowsRead: read, rowsWritten: matched + unmatched + marks + answers, rowsSkipped: left };
}

import type { libraryItems, librarySnapshots, seriesEpisodes } from '../db/schema/index.js';
import { params } from './params.js';
import { decodeWatched, hasWatchedBit, isAnchorMissing } from './watched.js';

type Item = Pick<
  typeof libraryItems.$inferSelect,
  | 'titleId'
  | 'stremioType'
  | 'removed'
  | 'ctime'
  | 'mtime'
  | 'lastWatched'
  | 'timeWatched'
  | 'timeOffset'
  | 'duration'
  | 'overallTimeWatched'
  | 'timesWatched'
  | 'flaggedWatched'
  | 'videoId'
  | 'watched'
>;
type Snapshot = Pick<typeof librarySnapshots.$inferSelect, keyof Item>;
type Episode = Omit<typeof seriesEpisodes.$inferSelect, 'readAt'>;

const DAY_MS = 86_400_000;
const daysBetween = (from: Date, to: Date) => (to.getTime() - from.getTime()) / DAY_MS;
export const lastPlayed = (item: Item) => item.lastWatched ?? item.mtime;

// `lastWatched` is set on items never played (SPEC §1.3), so only the counters show a play
export const hasPlayed = (item: Item) =>
  [item.timeWatched, item.timeOffset, item.overallTimeWatched, item.timesWatched, item.flaggedWatched].some(
    (count) => count > 0,
  );

/**
 * Whether the item was only looked at (SPEC §5.1): played, never finished, and for less than a tenth of it. The time
 * played tells, not the position, which a jump moves. A duration of 0 is not known yet.
 */
export const isLook = (item: Item) =>
  item.duration > 0 &&
  item.timesWatched === 0 &&
  item.flaggedWatched === 0 &&
  Math.max(item.timeWatched, item.overallTimeWatched) < item.duration * params.film_sampled_ratio &&
  (item.stremioType === 'series'
    ? !hasWatchedBit(item.watched ?? '')
    : item.timeOffset < item.duration * params.film_watched_ratio) &&
  hasPlayed(item);

/** Whether somebody watched it: a play that was more than a look. */
export const wasWatched = (item: Item) => hasPlayed(item) && !isLook(item);

type Marks = Pick<Item, 'timesWatched' | 'timeWatched' | 'overallTimeWatched'>;

/**
 * Whether the item is as a mark by hand leaves it (SPEC §1.3): a count and no position, with no play flagged. A series
 * with play time and a bitfield had its episodes played or marked, so there only a count that rose from 0 with no play
 * since a snapshot shows the mark.
 */
export const isMarked = (
  item: Marks & Pick<Item, 'stremioType' | 'flaggedWatched' | 'timeOffset' | 'watched'>,
  snapshots: readonly Marks[] = [],
) =>
  item.timesWatched > 0 &&
  item.timeOffset === 0 &&
  ((item.flaggedWatched === 0 &&
    (item.stremioType !== 'series' || (item.timeWatched === 0 && item.overallTimeWatched === 0) || !item.watched)) ||
    snapshots.some(
      (snapshot) =>
        snapshot.timesWatched === 0 &&
        snapshot.timeWatched === item.timeWatched &&
        snapshot.overallTimeWatched === item.overallTimeWatched,
    ));

// SPEC §5.1
const unplayed = (item: Item) =>
  item.removed
    ? { value: params.film_in_progress_engagement, kind: 'in_progress' as const }
    : { value: params.watchlist_engagement, kind: 'watchlist' as const };

// SPEC §5.1: a look counts as no play. Stremio stores a title only played as removed, so that says nothing here
const looked = (item: Item) =>
  item.removed ? { value: params.looked_engagement, kind: 'looked' as const } : unplayed(item);

/** What an item says whose play was nobody's: as little as a look (SPEC §5.1). */
export const unwatched = looked;

function film(item: Item, today: Date) {
  const ratio = item.duration > 0 ? item.timeOffset / item.duration : 0;
  const completion = Math.max(ratio, item.flaggedWatched);
  // Stremio's own test of a watched film, which a mark passes with no play
  if (item.timesWatched > 0 || item.flaggedWatched > 0 || completion >= params.film_watched_ratio) {
    return item.timesWatched >= params.film_rewatch_times
      ? { value: params.film_rewatched_engagement, kind: 'rewatched' as const }
      : { value: params.film_watched_engagement, kind: 'watched' as const };
  }
  if (!hasPlayed(item)) return unplayed(item);
  if (isLook(item)) return looked(item);
  if (daysBetween(lastPlayed(item), today) <= params.film_stale_days) {
    return { value: params.film_in_progress_engagement, kind: 'in_progress' as const };
  }
  if (completion >= params.film_abandoned_ratio || completion === 0) {
    return { value: params.film_unfinished_engagement, kind: 'unfinished' as const };
  }
  return completion >= params.film_sampled_ratio
    ? { value: params.film_abandoned_engagement, kind: 'abandoned' as const }
    : { value: params.film_sampled_engagement, kind: 'sampled' as const };
}

// A series video id is `tt…:season:episode`
function playedUpTo(item: Item) {
  const [, season = 0, episode = 0] = item.videoId?.split(':').map(Number) ?? [];
  return season > 0 ? { season, episode } : undefined;
}

/**
 * The regular episodes marked as watched. An unreadable bitfield counts as none. The bitfield indexes
 * Cinemeta's list, so when TMDB's lacks its anchor, every aired episode up to the last played one counts.
 */
function watchedEpisodes(item: Item, episodes: readonly Episode[], aired: readonly Episode[]) {
  if (!item.watched) return [];
  const toVideo = ({ seasonNumber, episodeNumber, airDate }: Episode) => ({
    id: `${item.titleId}:${seasonNumber}:${episodeNumber}`,
    season: seasonNumber,
    episode: episodeNumber,
    released: airDate,
  });
  const videos = episodes.map(toVideo);
  if (isAnchorMissing(item.watched, videos)) {
    const last = playedUpTo(item);
    if (!last) return [];
    return aired
      .map(toVideo)
      .filter((v) => v.season < last.season || (v.season === last.season && v.episode <= last.episode));
  }
  try {
    return decodeWatched(item.watched, videos).filter((video) => video.season > 0);
  } catch {
    return [];
  }
}

/** What the episodes say about a series on a date. Specials (season 0) do not count. */
function progress(item: Item, episodes: readonly Episode[], date: Date) {
  const day = date.toISOString().slice(0, 10);
  const regular = episodes.filter((episode) => episode.seasonNumber > 0);
  const aired = regular.filter((episode) => episode.airDate !== null && episode.airDate <= day);
  const marked = watchedEpisodes(item, episodes, aired);
  const markedIds = new Set(marked.map((video) => `${video.season}:${video.episode}`));
  const watched = aired.filter((episode) => markedIds.has(`${episode.seasonNumber}:${episode.episodeNumber}`)).length;

  const last = playedUpTo(item) ?? marked.at(-1);
  const finale = regular.reduce((max, e) => (e.seasonNumber === last?.season ? Math.max(max, e.episodeNumber) : max), 0);

  const caughtUp = aired.length > 0 && watched === aired.length;
  const next = regular
    .filter((e) => last && (e.seasonNumber > last.season || (e.seasonNumber === last.season && e.episodeNumber > last.episode)))
    .filter((e) => !markedIds.has(`${e.seasonNumber}:${e.episodeNumber}`))
    .toSorted((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber)
    .at(0);
  return {
    last,
    /** The first episode after `last` that is not marked, aired or not. */
    next,
    /** Whether that is in a season already begun. */
    midSeason: next !== undefined && (next.seasonNumber === last?.season || marked.some((video) => video.season === next.seasonNumber)),
    aired: aired.length,
    watched,
    finished: caughtUp || (finale > 0 && last?.episode === finale),
    seasons: Math.max(last?.season ?? 0, ...marked.map((video) => video.season)),
    // A list that lacks the bitfield's anchor marks episodes with no bit set, which says nothing of a look
    played: wasWatched(item) || (marked.length > 0 && !isLook(item)),
  };
}

/** Whether anything in the item was watched by the date, an episode only marked as watched included. */
export const wasPlayed = (item: Item, episodes: readonly Episode[], date: Date) => progress(item, episodes, date).played;

function driftedValue(depth: number) {
  const { drifted_min_depth: low, drifted_max_depth: high } = params;
  const { drifted_min_engagement: min, drifted_max_engagement: max } = params;
  const clamped = Math.min(high, Math.max(low, depth));
  return min + ((clamped - low) / (high - low)) * (max - min);
}

/** A state still finished when the series was played again, more than a year later. */
function replayed(item: Item, snapshots: readonly Snapshot[], episodes: readonly Episode[]) {
  const { lastWatched } = item;
  if (!lastWatched) return false;
  return snapshots.some((snapshot) => {
    if (!snapshot.lastWatched) return false;
    if (daysBetween(snapshot.lastWatched, lastWatched) <= params.series_rewatch_gap_days) return false;
    const { played, finished } = progress(snapshot, episodes, lastWatched);
    return played && finished;
  });
}

/** The latest mark of the whole series that still stands: one unmarked since counts 0. */
function standingMark(item: Item, snapshots: readonly Snapshot[]) {
  if (item.timesWatched === 0) return undefined;
  const [mark] = [item, ...snapshots]
    .filter((state) => isMarked(state, snapshots))
    .toSorted((a, b) => b.mtime.getTime() - a.mtime.getTime());
  const undone = mark && snapshots.some((snapshot) => snapshot.timesWatched === 0 && snapshot.mtime > mark.mtime);
  return undone ? undefined : mark;
}

/** The last season that had aired when the series was marked. */
function seasonsAired(episodes: readonly Episode[], date: Date) {
  const day = date.toISOString().slice(0, 10);
  return episodes.reduce(
    (max, { seasonNumber, airDate }) => (airDate !== null && airDate <= day ? Math.max(max, seasonNumber) : max),
    0,
  );
}

function series(item: Item, snapshots: readonly Snapshot[], episodes: readonly Episode[], today: Date) {
  const { last, aired, watched, finished, seasons, played } = progress(item, episodes, today);
  if (!played) return hasPlayed(item) ? looked(item) : unplayed(item);
  if (replayed(item, snapshots, episodes)) {
    return { value: params.series_rewatched_engagement, kind: 'rewatched' as const };
  }
  const mark = standingMark(item, snapshots);
  if (finished || mark) {
    const reached = mark ? Math.max(seasons, seasonsAired(episodes, lastPlayed(mark))) : seasons;
    return reached >= params.committed_seasons
      ? { value: params.committed_engagement, kind: 'committed' as const }
      : { value: params.completed_engagement, kind: 'completed' as const };
  }
  const stale = daysBetween(lastPlayed(item), today) > params.series_stale_days && watched < aired;
  if (!stale) return { value: params.series_in_progress_engagement, kind: 'in_progress' as const };
  const { dropped_early_season: season, dropped_early_episode: episode } = params;
  const early = last !== undefined && (last.season < season || (last.season === season && last.episode <= episode));
  return early && aired >= params.dropped_early_min_aired
    ? { value: params.dropped_early_engagement, kind: 'dropped_early' as const }
    : { value: driftedValue(watched / aired), kind: 'drifted' as const };
}

/** How much a library item says "more like this", in [-1, 1] (SPEC §5.1). Episodes are those of the item's series. */
export function engagement(item: Item, snapshots: readonly Snapshot[], episodes: readonly Episode[], today: Date) {
  return item.stremioType === 'series' ? series(item, snapshots, episodes, today) : film(item, today);
}

const later = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);

/**
 * When whoever watched the title was done with it, by the date (SPEC §5.4): finished, or left as long ago as §5.1
 * says. Undefined while they are still watching. A series waits for a season that is still coming out, and one finished
 * before and taken up again is judged by what is watched now.
 */
export function doneWatching(item: Item, episodes: readonly Episode[], date: Date): Date | undefined {
  const { kind } = engagement(item, [], episodes, date);
  const played = lastPlayed(item);
  switch (kind) {
    case 'watchlist':
    case 'looked':
    case 'in_progress':
      return undefined;
    case 'unfinished':
    case 'abandoned':
    case 'sampled':
      return later(played, params.film_stale_days);
    case 'dropped_early':
    case 'drifted': {
      const { next } = progress(item, episodes, date);
      if (!next) return later(played, params.series_stale_days);
      if (!next.airDate) return undefined;
      // After a break in the season, nobody has left before they had time for the new episode
      const out = new Date(next.airDate);
      const left = later(out > played ? out : played, params.series_stale_days);
      return left <= date ? left : undefined;
    }
    default:
      return item.stremioType === 'series' && !isMarked(item) && progress(item, episodes, date).midSeason ? undefined : played;
  }
}

/** The age SPEC §5.2 decays by: since the last play, or since a watchlist title was added. A mark has its own. */
export function engagementAgeDays(
  item: Item,
  kind: ReturnType<typeof engagement>['kind'],
  today: Date,
  snapshots: readonly Snapshot[] = [],
): number {
  const since = kind === 'watchlist' ? (item.ctime ?? item.mtime) : lastPlayed(item);
  // The day of a mark says when it was made, not when the title was seen
  const age = Math.max(0, daysBetween(since, today));
  return kind !== 'watchlist' && isMarked(item, snapshots) ? age + params.marked_age_days : age;
}

// SPEC §5.2
export function recencyWeight(value: number, ageDays: number): number {
  const delay = value < 0 ? params.negative_decay_delay_days : 0;
  return 0.5 ** (Math.max(0, ageDays - delay) / params.positive_half_life_days);
}

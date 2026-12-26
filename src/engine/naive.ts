import type { libraryItems, titleRelated, titles } from '../db/schema/index.js';
import { isMarked } from './engagement.js';
import { params } from './params.js';

type LibraryItem = typeof libraryItems.$inferSelect;
type Watched = Pick<LibraryItem, 'titleId' | 'lastWatched'>;

/** The rough rule until the engagement engine: flagged or marked watched, or a series played past S1E3. */
export function isWatched(item: Parameters<typeof isMarked>[0] & Pick<LibraryItem, 'videoId'>): boolean {
  if (item.flaggedWatched > 0 || isMarked(item) || (item.stremioType === 'movie' && item.timesWatched > 0)) return true;
  // A series video id is `tt…:season:episode`
  const [, season = 0, episode = 0] = item.videoId?.split(':').map(Number) ?? [];
  const { rough_watched_season: lastSeason, rough_watched_episode: lastEpisode } = params;
  return item.stremioType === 'series' && (season > lastSeason || (season === lastSeason && episode > lastEpisode));
}

/**
 * Ranks every title related to a watched one by how many watched titles led to it, then by popularity.
 * Library titles are left out. The reason names the seed watched most recently.
 */
export function rankNaive({
  watched,
  library,
  links,
  titles: known,
}: {
  watched: Watched[];
  library: Pick<LibraryItem, 'titleId'>[];
  links: (typeof titleRelated.$inferSelect)[];
  titles: Pick<typeof titles.$inferSelect, 'imdbId' | 'name' | 'popularity'>[];
}) {
  const byId = new Map(known.map((title) => [title.imdbId, title]));
  const seeds = new Map(watched.map((item) => [item.titleId, item]));
  const excluded = new Set(library.map((item) => item.titleId));
  const candidates = new Map<string, Map<string, Watched>>();
  for (const { seedTitleId, titleId } of links) {
    const seed = seeds.get(seedTitleId);
    if (!seed || excluded.has(titleId)) continue;
    candidates.set(titleId, (candidates.get(titleId) ?? new Map()).set(seedTitleId, seed));
  }

  const time = (item: Watched) => item.lastWatched?.getTime() ?? 0;
  const popularity = (titleId: string) => byId.get(titleId)?.popularity ?? 0;

  return [...candidates]
    .sort(
      ([a, aSeeds], [b, bSeeds]) =>
        bSeeds.size - aSeeds.size || popularity(b) - popularity(a) || a.localeCompare(b),
    )
    .map(([titleId, from]) => {
      const [latest] = [...from.values()].sort((a, b) => time(b) - time(a) || a.titleId.localeCompare(b.titleId));
      return { titleId, reason: `Because you watched ${byId.get(latest!.titleId)!.name}` };
    });
}

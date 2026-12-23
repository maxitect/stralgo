import type { readAudiences } from '../db/audiences.js';
import type {
  externalWatches,
  libraryItems,
  librarySnapshots,
  seriesEpisodes,
  viewers,
} from '../db/schema/index.js';
import { engagement } from '../engine/engagement.js';

// SPEC §9.2
export const HIDDEN_COUNT = 15;

const FINISHED = new Set<ReturnType<typeof engagement>['kind']>(['watched', 'rewatched', 'completed', 'committed']);

type Item = typeof libraryItems.$inferSelect;
type Snapshot = typeof librarySnapshots.$inferSelect;

export type History = {
  items: Item[];
  snapshots: Snapshot[];
  episodes: (typeof seriesEpisodes.$inferSelect)[];
  externalWatches: (typeof externalWatches.$inferSelect)[];
  audiences: Awaited<ReturnType<typeof readAudiences>>;
};

const lastTouched = (item: Pick<Item, 'lastWatched' | 'mtime'>) => item.lastWatched ?? item.mtime;

/**
 * Hides the viewer's latest finished titles and keeps only what was known before the first of them (SPEC §9.2).
 * A title counts as finished by what was aired when it was last watched, so the split does not depend on the day it
 * runs. With one configured viewer every title is theirs. Returns no cutoff when too few titles qualify.
 */
export function splitHistory(history: History, viewer: Pick<typeof viewers.$inferSelect, 'id'>, viewerCount: number) {
  const marked = new Set(
    history.externalWatches.filter((watch) => watch.viewerId === viewer.id).map((watch) => watch.titleId),
  );
  const snapshotsByTitle = Map.groupBy(history.snapshots, (snapshot) => snapshot.titleId);
  const episodesByTitle = Map.groupBy(history.episodes, (episode) => episode.titleId);

  const finished = history.items
    .flatMap((item) => {
      const { titleId, lastWatched } = item;
      if (!lastWatched || marked.has(titleId)) return [];
      if (viewerCount > 1 && !history.audiences.get(titleId)?.viewerIds.includes(viewer.id)) return [];
      const { kind } = engagement(
        item,
        snapshotsByTitle.get(titleId) ?? [],
        episodesByTitle.get(titleId) ?? [],
        lastWatched,
      );
      return FINISHED.has(kind) ? [{ titleId, lastWatched }] : [];
    })
    .sort((a, b) => b.lastWatched.getTime() - a.lastWatched.getTime() || a.titleId.localeCompare(b.titleId));

  if (finished.length < HIDDEN_COUNT) return { finished: finished.length };

  const latest = finished.slice(0, HIDDEN_COUNT);
  const cutoff = latest.at(-1)!.lastWatched;
  const hidden = latest.map(({ titleId }) => titleId);
  const isHidden = new Set(hidden);
  const before = (item: Pick<Item, 'titleId' | 'lastWatched' | 'mtime'>) =>
    !isHidden.has(item.titleId) && lastTouched(item) < cutoff;

  const items = history.items.filter(before);
  const visibleIds = new Set(items.map((item) => item.titleId));
  // A mark says nothing about when the title was watched, so it outlives the cutoff
  const known = (titleId: string) => !isHidden.has(titleId) && (visibleIds.has(titleId) || marked.has(titleId));

  const visible: History = {
    items,
    snapshots: history.snapshots.filter((snapshot) => visibleIds.has(snapshot.titleId) && before(snapshot)),
    episodes: history.episodes.filter((episode) => visibleIds.has(episode.titleId)),
    externalWatches: history.externalWatches.filter((watch) => !isHidden.has(watch.titleId)),
    audiences: new Map([...history.audiences].filter(([titleId]) => known(titleId))),
  };
  return { finished: finished.length, split: { hidden, cutoff, visible, marked } };
}

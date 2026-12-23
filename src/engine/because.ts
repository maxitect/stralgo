import { cosine } from './attribution.js';
import { engagement, lastPlayed } from './engagement.js';
import { params } from './params.js';
import { audienceShare, type ProfileInputs } from './profile.js';

type Title = ProfileInputs['titles'][number];

const DAY_MS = 86_400_000;
const dayOf = (date: Date) => Math.floor(date.getTime() / DAY_MS);
const finishedKinds: ReadonlySet<ReturnType<typeof engagement>['kind']> = new Set([
  'watched',
  'rewatched',
  'completed',
  'committed',
]);

/**
 * The finished title `Because You Watched` is built on for the date's UTC day (SPEC §6.8).
 * No anchor is stored: every day since the first finish is replayed, so that a day never repeats the one before,
 * even when a title has entered or left the window in between.
 */
export function pickAnchor<T extends Pick<Title, 'titleId' | 'item' | 'snapshots' | 'episodes'>>(
  libraryItems: readonly T[],
  date: Date,
): T | undefined {
  const today = dayOf(date);
  const days = new Map<number, { title: T; value: number; finished: number }[]>();
  for (const title of libraryItems) {
    const { item, snapshots, episodes } = title;
    if (!item) continue;
    const finished = lastPlayed(item).getTime();
    const from = dayOf(lastPlayed(item));
    // Judged on each day of the window: a newly aired episode unfinishes a series
    for (let day = from; day <= Math.min(today, from + params.because_window_days); day++) {
      const { value, kind } = engagement(item, snapshots, episodes, new Date(day * DAY_MS));
      if (!finishedKinds.has(kind)) continue;
      const candidates = days.get(day) ?? [];
      candidates.push({ title, value, finished });
      days.set(day, candidates);
    }
  }

  let anchor: T | undefined;
  for (let day = Math.min(...days.keys()); day <= today; day++) {
    const top = (days.get(day) ?? [])
      .sort((a, b) => b.value - a.value || b.finished - a.finished || a.title.titleId.localeCompare(b.title.titleId))
      .slice(0, params.because_rotation_size);
    const index = day % top.length;
    const pick = top[index]?.title;
    anchor = pick && pick === anchor ? top[(index + 1) % top.length]!.title : pick;
  }
  return anchor;
}

/** The viewers the anchor's row serves: those whose profile the anchor is in (SPEC §5.3). */
export const anchorAudience = (
  anchor: Pick<Title, 'titleId' | 'audience' | 'seen' | 'snapshots' | 'episodes'>,
  viewers: ProfileInputs['viewers'],
) => viewers.filter(({ id }) => audienceShare(anchor, id, viewers.length) > 0).map(({ id }) => id);

/** The titles closest to the anchor, most similar first. The caller leaves out the ineligible and the placed. */
export function anchorNeighbours(
  anchor: { titleId: string; vector: readonly number[] },
  candidates: readonly { titleId: string; vector: readonly number[] }[],
  size: number,
) {
  return candidates
    .filter(({ titleId }) => titleId !== anchor.titleId)
    .map(({ titleId, vector }) => ({ titleId, similarity: cosine(anchor.vector, vector) }))
    .sort((a, b) => b.similarity - a.similarity || a.titleId.localeCompare(b.titleId))
    .slice(0, size);
}

import { cosine } from './attribution.js';
import { engagement, isMarked, lastPlayed } from './engagement.js';
import { params } from './params.js';
import { answer, audienceShare, outplayed, type ProfileInputs } from './profile.js';
import { nobodyWatched } from './seen.js';

type Title = ProfileInputs['titles'][number];

const DAY_MS = 86_400_000;
const dayOf = (date: Date) => Math.floor(date.getTime() / DAY_MS);
const finishedKinds: ReadonlySet<ReturnType<typeof engagement>['kind']> = new Set([
  'watched',
  'rewatched',
  'completed',
  'committed',
]);

// Whatever Stremio calls it: a series with no episodes listed is never finished
const isSeries = ({ episodes }: Pick<Title, 'episodes'>) => episodes.length > 0;

// Only all right is no reason to want more of it
const unwanted: ReadonlySet<string> = new Set(['fine', 'disliked', 'not_interested']);

/**
 * The viewers the anchor's row serves: those whose profile the anchor is in (SPEC §5.3), less those whose answer on
 * the date is that it was fine, that they disliked it or that they are not interested. A later play replaces the latter
 * (SPEC §5.1).
 */
export const anchorAudience = (
  anchor: Pick<Title, 'titleId' | 'item' | 'audience' | 'seen' | 'opinions' | 'snapshots' | 'episodes'>,
  viewers: readonly Pick<ProfileInputs['viewers'][number], 'id'>[],
  date: Date,
) =>
  viewers
    .filter(({ id }) => {
      if (!audienceShare(anchor, id, viewers.length)) return false;
      const opinion = answer(anchor, id)?.opinion;
      return !opinion || !unwanted.has(opinion) || outplayed(anchor, id, viewers.length, date);
    })
    .map(({ id }) => id);

/**
 * The finished title `Because You Watched` is built on for the date's UTC day (SPEC §6.8).
 * No anchor is stored: every day since the first finish is replayed, so that a day never repeats the one before,
 * even when a title has entered or left the window in between.
 */
export function pickAnchor<
  T extends Pick<Title, 'titleId' | 'item' | 'snapshots' | 'episodes' | 'audience' | 'seen' | 'opinions'>,
>(
  libraryItems: readonly T[],
  viewers: readonly Pick<ProfileInputs['viewers'][number], 'id'>[],
  date: Date,
): T | undefined {
  const today = dayOf(date);
  const days = new Map<number, { title: T; value: number; finished: number }[]>();
  for (const title of libraryItems) {
    const { item, snapshots, episodes } = title;
    // A mark is no recent finish, and what nobody watched was not watched
    if (!item || isMarked(item, snapshots) || nobodyWatched(title)) continue;
    const finished = lastPlayed(item).getTime();
    const from = dayOf(lastPlayed(item));
    // From the day after the finish, which the sync has not seen before: an earlier day must replay as it ran.
    // Judged on each day of the window: a newly aired episode unfinishes a series
    for (let day = from + 1; day <= Math.min(today, from + params.because_window_days); day++) {
      // The answers given by this day's instant, so that a day replays as it ran
      const at = date.getTime() - (today - day) * DAY_MS;
      const opinions = title.opinions?.filter(({ updatedAt }) => updatedAt.getTime() <= at);
      // A title nobody is left to serve takes no turn
      if (!anchorAudience({ ...title, opinions }, viewers, new Date(at)).length) continue;
      const { value, kind } = engagement(item, snapshots, episodes, new Date(day * DAY_MS));
      if (!finishedKinds.has(kind)) continue;
      const candidates = days.get(day) ?? [];
      candidates.push({ title, value, finished });
      days.set(day, candidates);
    }
  }

  let anchor: T | undefined;
  for (let day = Math.min(...days.keys()); day <= today; day++) {
    const ranked = (days.get(day) ?? []).sort(
      (a, b) => b.value - a.value || b.finished - a.finished || a.title.titleId.localeCompare(b.title.titleId),
    );
    const [films, series] = [false, true].map((wanted) =>
      ranked
        .filter(({ title }) => isSeries(title) === wanted)
        .slice(0, params.because_rotation_size)
        .map(({ title }) => title),
    ) as [T[], T[]];

    if (films.length && series.length) {
      // Each type has every other day, so its own rotation moves on every second day
      const turns = day % 2 ? [series, films] : [films, series];
      const [first, other] = turns.map((top) => top[Math.floor(day / 2) % top.length]);
      // Starts after a day with one type, whose anchor ignores the parity. The turns can then stay swapped
      anchor = first === anchor ? other : first;
    } else {
      const top = films.length ? films : series;
      const index = day % top.length;
      const pick = top[index];
      anchor = pick && pick === anchor ? top[(index + 1) % top.length] : pick;
    }
  }
  return anchor;
}

/** The titles closest to the anchor, most similar first. The caller leaves out the ineligible. */
export function anchorNeighbours(
  anchor: { titleId: string; vector: ArrayLike<number> },
  candidates: readonly { titleId: string; vector: ArrayLike<number> }[],
) {
  return candidates
    .filter(({ titleId }) => titleId !== anchor.titleId)
    .map(({ titleId, vector }) => ({ titleId, similarity: cosine(anchor.vector, vector) }))
    .sort((a, b) => b.similarity - a.similarity || a.titleId.localeCompare(b.titleId));
}

import type { viewers } from '../db/schema/index.js';
import { engagement, isMarked } from '../engine/engagement.js';
import { answer, type ProfileInputs } from '../engine/profile.js';

// SPEC §9.2
export const HIDDEN_COUNT = 15;

const FINISHED = new Set<ReturnType<typeof engagement>['kind']>(['watched', 'rewatched', 'completed', 'committed']);

const TURNED_DOWN = new Set<NonNullable<ReturnType<typeof answer>>['opinion']>(['disliked', 'not_interested']);

type Title = ProfileInputs['titles'][number];

const lastTouched = (item: Pick<NonNullable<Title['item']>, 'lastWatched' | 'mtime'>) => item.lastWatched ?? item.mtime;

/**
 * What a title carried before the cutoff. A mark or an answer says nothing about when the title was watched, so it
 * keeps the title known to the viewer who gave it, without its library state.
 */
function before(title: Title, cutoff: Date, told: boolean): Title[] {
  const { item, snapshots } = title;
  if (item && lastTouched(item) < cutoff) {
    // Episodes aired later stay: engagement counts only those aired by its date
    return [{ ...title, snapshots: snapshots.filter((snapshot) => lastTouched(snapshot) < cutoff) }];
  }
  return told ? [{ ...title, item: undefined, snapshots: [], episodes: [] }] : [];
}

/**
 * Hides the viewer's latest finished titles and keeps only what was known before the first of them (SPEC §9.2).
 * A title counts as finished by what had aired when it was last watched, so the split does not depend on the day it
 * runs. With one configured viewer every title is theirs. Returns no split when too few titles qualify.
 */
export function splitHistory(inputs: ProfileInputs, viewer: Pick<typeof viewers.$inferSelect, 'id'>, count = HIDDEN_COUNT) {
  const own = (title: Title) => title.seen.some((mark) => mark.viewerId === viewer.id);
  const turnedDown = (title: Title) => {
    const given = answer(title, viewer.id);
    return !!given && TURNED_DOWN.has(given.opinion);
  };
  const theirs = (title: Title) => inputs.viewers.length === 1 || title.audience?.viewerIds.includes(viewer.id);

  const finished = inputs.titles
    .flatMap((title) => {
      const { titleId, item, snapshots, episodes } = title;
      const lastWatched = item?.lastWatched;
      // The day of a mark is not the day of a watch
      if (!item || !lastWatched || isMarked(item, snapshots) || own(title) || turnedDown(title) || !theirs(title)) return [];
      const { kind } = engagement(item, snapshots, episodes, lastWatched);
      return FINISHED.has(kind) ? [{ titleId, lastWatched }] : [];
    })
    .sort((a, b) => b.lastWatched.getTime() - a.lastWatched.getTime() || a.titleId.localeCompare(b.titleId));

  if (finished.length < count) return { finished: finished.length };

  const latest = finished.slice(0, count);
  const cutoff = latest.at(-1)!.lastWatched;
  const hidden = latest.map(({ titleId }) => titleId);
  return { finished: finished.length, split: { hidden, cutoff, visible: visibleBefore(inputs, viewer, hidden, cutoff) } };
}

/** What is left of the history once `hidden` is taken out, as it stood for the viewer before the cutoff. */
export function visibleBefore(
  inputs: ProfileInputs,
  viewer: Pick<typeof viewers.$inferSelect, 'id'>,
  hidden: readonly string[],
  cutoff: Date,
): ProfileInputs {
  const isHidden = new Set(hidden);
  // A hidden title leaves whole, with every viewer's mark and answer on it
  const titles = inputs.titles.flatMap((title) =>
    isHidden.has(title.titleId)
      ? []
      : before(title, cutoff, title.seen.some((mark) => mark.viewerId === viewer.id) || !!answer(title, viewer.id)),
  );
  return { ...inputs, titles };
}

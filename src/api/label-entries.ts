import { readVectors } from '../db/embeddings.js';
import { readSpans } from '../db/title-years.js';
import { activeViewers, readLabels, readLibrary } from '../db/labels.js';
import { guessAudience } from '../engine/attribution.js';
import { engagement, hasPlayed, isLook, isMarked, wasPlayed } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { isImdbId } from '../jobs/library-row.js';
import type { HouseholdDb } from '../db/index.js';

type Library = Awaited<ReturnType<typeof readLibrary>>[number];

/** The engagement kind in plain words. A removed title that was never played counts as in progress (SPEC §5.1). */
function describe(item: Library['item'], { kind, value }: ReturnType<typeof engagement>) {
  const played = hasPlayed(item);
  switch (kind) {
    case 'watchlist':
      return { text: played ? 'Added, only checked' : 'Added, never played', played: false };
    case 'looked':
      return { text: 'Only checked', played: false };
    case 'in_progress':
      return !played && value === params.film_in_progress_engagement
        ? { text: 'Added then removed, never played', played: false }
        : { text: 'Part watched', played: true };
    case 'unfinished':
      return { text: item.timeOffset > 0 ? 'Stopped past halfway' : 'Opened, no progress recorded', played: true };
    default: {
      const words = {
        rewatched: 'Watched more than once',
        watched: 'Watched',
        abandoned: 'Stopped part way',
        sampled: 'Stopped near the start',
        committed: 'Watched several seasons',
        completed: 'Finished',
        dropped_early: 'Dropped early',
        drifted: 'Drifted away',
      };
      return { text: words[kind], played: true };
    }
  }
}

/**
 * The library split into titles to label, each with its guess, and titles labelled by hand. Strongest
 * engagement comes first: those teach the guess the most.
 */
export async function labelEntries(db: HouseholdDb, today: Date) {
  const viewers = await activeViewers(db);
  const viewerIds = viewers.map(({ id }) => id);
  const library = (await readLibrary(db)).filter(({ item }) => isImdbId(item.titleId));
  const ids = library.map(({ item }) => item.titleId);
  const labels = await readLabels(db, ids);
  const vectors = await readVectors(ids);
  const spans = await readSpans(ids);

  // Nobody is asked who only checked a title (SPEC §5.4)
  const looks = new Set(library.flatMap(({ item }) => (isLook(item) ? [item.titleId] : [])));

  const entries = library
    .map(({ item, title, snapshots, episodes }) => {
      const state = engagement(item, snapshots, episodes, today);
      const { text, played } = describe(item, state);
      return {
        titleId: item.titleId,
        name: title.name,
        type: title.type,
        year: spans.get(item.titleId) ?? title.releaseDate?.slice(0, 4),
        engagement: text,
        strength: Math.abs(state.value),
        unplayed: !wasPlayed(item, episodes, today),
        lastWatched: played && !isMarked(item, snapshots) ? item.lastWatched : null,
      };
    })
    .sort(
      (a, b) =>
        b.strength - a.strength ||
        (b.lastWatched?.getTime() ?? 0) - (a.lastWatched?.getTime() ?? 0) ||
        a.name.localeCompare(b.name) ||
        a.titleId.localeCompare(b.titleId),
    );

  const neighbours = [...labels].flatMap(([titleId, label]) => {
    const vector = vectors.get(titleId);
    // What nobody watched teaches the guess nothing, and takes no neighbour's place
    return vector && label.viewerIds.length ? [{ titleId, vector, viewerIds: label.viewerIds }] : [];
  });
  return {
    viewers,
    unlabelled: entries
      .filter(({ titleId }) => !labels.has(titleId) && !looks.has(titleId))
      .map((entry) => ({
        ...entry,
        audience: guessAudience(vectors.get(entry.titleId), neighbours, viewerIds),
        seen: false,
      })),
    labelled: entries.flatMap((entry) => {
      const label = labels.get(entry.titleId);
      return label ? [{ ...entry, audience: label.viewerIds, seen: label.viewerIds.some((id) => label.seenBy.includes(id)) }] : [];
    }),
  };
}

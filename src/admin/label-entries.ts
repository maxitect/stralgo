import { readAudiences } from '../db/audiences.js';
import { readVectors } from '../db/embeddings.js';
import { activeViewers, readLabels, readLibrary } from '../db/labels.js';
import { guessAudience } from '../engine/attribution.js';
import { engagement, hasPlayed } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { isImdbId } from '../jobs/library-row.js';

type Library = Awaited<ReturnType<typeof readLibrary>>[number];

/** The engagement kind in plain words. A removed title that was never played counts as in progress (SPEC §5.1). */
function describe(item: Library['item'], { kind, value }: ReturnType<typeof engagement>) {
  const played = hasPlayed(item);
  switch (kind) {
    case 'watchlist':
      return { text: 'Added, never played', played: false };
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
 * The library split into the queue of the attribution engine's guesses, titles with no audience, each with the
 * labelling pass's guess, and titles labelled by hand or automatically. Strongest engagement comes first: those
 * teach the guess the most.
 */
export async function labelEntries(today: Date) {
  const viewers = await activeViewers();
  const viewerIds = viewers.map(({ id }) => id);
  const library = (await readLibrary()).filter(({ item }) => isImdbId(item.titleId));
  const ids = library.map(({ item }) => item.titleId);
  const labels = await readLabels(ids);
  const audiences = await readAudiences(ids);
  const vectors = await readVectors(ids);

  const entries = library
    .map(({ item, title, snapshots, episodes }) => {
      const state = engagement(item, snapshots, episodes, today);
      const { text, played } = describe(item, state);
      return {
        titleId: item.titleId,
        name: title.name,
        type: title.type,
        year: title.releaseDate?.slice(0, 4),
        engagement: text,
        strength: Math.abs(state.value),
        lastWatched: played ? item.lastWatched : null,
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
    return vector ? [{ titleId, vector, viewerIds: label.viewerIds }] : [];
  });
  return {
    viewers,
    queued: entries.flatMap((entry) => {
      const found = audiences.get(entry.titleId);
      return found?.source === 'guess' ? [{ ...entry, audience: found.viewerIds, seen: false, automatic: false }] : [];
    }),
    unlabelled: entries
      .filter(({ titleId }) => !audiences.has(titleId))
      .map((entry) => ({
        ...entry,
        audience: guessAudience(vectors.get(entry.titleId), neighbours, viewerIds),
        seen: false,
        automatic: false,
      })),
    labelled: entries.flatMap((entry) => {
      const found = audiences.get(entry.titleId);
      if (!found || found.source === 'guess') return [];
      const seen = (labels.get(entry.titleId)?.seenBy.length ?? 0) > 0;
      return [{ ...entry, audience: found.viewerIds, seen, automatic: found.source === 'auto' }];
    }),
  };
}

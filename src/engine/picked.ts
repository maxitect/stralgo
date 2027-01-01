import type { librarySnapshots } from '../db/schema/index.js';
import { markedSince, watchedSince } from './who.js';

/**
 * Whether a title of the household's row was watched, or marked as watched, since it was put there (SPEC §8.3). A look
 * is neither.
 */
export function watchedSincePicked(
  snapshots: readonly Omit<typeof librarySnapshots.$inferSelect, 'householdId'>[],
  episodes: Parameters<typeof watchedSince>[1],
  pickedAt: Date,
  today: Date,
): boolean {
  if (watchedSince(snapshots, episodes, pickedAt, today)) return true;
  const [latest] = snapshots.toSorted((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime() || b.id - a.id);
  const marked = latest && markedSince(latest, snapshots);
  return !!marked && marked >= pickedAt;
}

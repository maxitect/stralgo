import { whenHouseholdGoes } from '../db/index.js';
import type { Undo } from '../db/who.js';

/**
 * What can still be taken back, by who did it. Kept until a restart, after which a label is corrected on the
 * Label page.
 */
export function undoStore() {
  const kept = new Map<string, Undo>();
  // As a restart would: it is rare, and a key says whose it is by a viewer or an account
  whenHouseholdGoes(() => kept.clear());
  return {
    keep: (key: string, undo: Undo) => void kept.set(key, undo),
    /** Runs the undo, once. False when there is none, or what it would take back has changed. */
    async take(key: string) {
      const undo = kept.get(key);
      if (!undo) return false;
      // Kept until it has run, so that one that fails can be tried again
      const undone = await undo();
      if (kept.get(key) === undo) kept.delete(key);
      return undone;
    },
  };
}

export type UndoStore = ReturnType<typeof undoStore>;

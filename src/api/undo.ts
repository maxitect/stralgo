import { whenHouseholdGoes } from '../db/index.js';

/**
 * Saves one answer of the Rate or Tastes page, or with no `write` undoes it, tapped at `at` on the phone
 * (SPEC §8.3). `givenBy`: somebody else gave or undid it, which says nothing of what the viewer answers themselves.
 */
export function answerSaver() {
  // When each answer was last taken back: a request that was still on its way must not bring it back. Kept only
  // until a restart, which outlasts any request
  const undone = new Map<string, number>();
  whenHouseholdGoes(() => undone.clear());
  return async (
    key: string,
    at: number,
    write: ((at: Date) => Promise<unknown>) | null,
    remove: (at: Date) => Promise<unknown>,
    givenBy: string | null = null,
  ) => {
    const own = undone.get(key) ?? 0;
    const forThem = `${key}:given`;
    // A phone's clock running ahead must not outrank later answers
    const tapped = new Date(Math.min(at, Date.now()));
    if (!write) {
      const undoneAs = givenBy ? forThem : key;
      undone.set(undoneAs, Math.max(tapped.getTime(), undone.get(undoneAs) ?? 0));
      await remove(tapped);
    } else if (tapped.getTime() > (givenBy ? Math.max(own, undone.get(forThem) ?? 0) : own)) {
      await write(tapped);
    }
  };
}

export type Save = ReturnType<typeof answerSaver>;
